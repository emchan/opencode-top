/**
 * llama.cpp server probing.
 *
 * A llama.cpp server exposes everything we need over plain HTTP:
 * - `/health` and `/props` identify it and describe the loaded model.
 * - `/v1/models` lists the loaded model(s).
 * - `/slots` reports per-slot state: prefill progress and generated tokens.
 * - `/metrics` (Prometheus) gives token counters for a live tokens/second.
 */
import type { LoadPhase, LlamaSlot, LlamaStats } from "./rpc"
import { clampPercent, numberOrNull, round } from "./util"

const REQUEST_TIMEOUT_MS = 1_500
const RESULT_TTL_MS = 1_000
const SPEED_WINDOW_MS = 30_000
const DEFAULT_PORTS = [8080, 8081, 8000]

interface Metrics {
  values: Map<string, number>
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "")
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))]
}

function average(values: number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

async function requestText(url: string, timeoutMs: number): Promise<string | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: "*/*" } })
    if (!response.ok) return undefined
    return await response.text()
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

async function requestJson(url: string, timeoutMs: number): Promise<Record<string, unknown> | undefined> {
  const text = await requestText(url, timeoutMs)
  if (text === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function looksLikeLlama(health: Record<string, unknown> | undefined, props: Record<string, unknown> | undefined): boolean {
  if (props) {
    for (const key of ["default_generation_settings", "total_slots", "model_path", "model_alias", "build_info", "chat_template"]) {
      if (key in props) return true
    }
  }
  if (health) {
    // {"status":"ok"} normally, {"error":...} while a model loads.
    return "status" in health || "error" in health
  }
  return false
}

function displayModel(value: string): string {
  const cleaned = value.replaceAll("\\", "/").split("/").pop() ?? value
  return cleaned.replace(/\.gguf$/i, "")
}

function parseMetrics(text: string): Metrics {
  const values = new Map<string, number>()
  for (const line of text.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const match = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{[^}]*\})?\s+(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|NaN|[+-]Inf)/.exec(trimmed)
    if (!match) continue
    const name = match[1]
    const value = Number(match[2])
    if (!Number.isFinite(value)) continue
    if (name.endsWith("_total") || name.endsWith("_count")) {
      values.set(name, (values.get(name) ?? 0) + value)
    } else if (name.endsWith("kv_cache_usage_ratio")) {
      values.set(name, Math.max(values.get(name) ?? 0, value))
    } else {
      values.set(name, value)
    }
  }
  return { values }
}

function slotProcessing(slot: Record<string, unknown>, left: number | null, progress: number | null, decoded: number): boolean {
  if (typeof slot.is_processing === "boolean") return slot.is_processing
  const state = slot.state
  if (state === 1 || state === "processing" || state === "generating") return true
  if (state === 0 || state === "idle") return false
  if (left !== null) return true
  if (progress !== null) return progress < 1
  return decoded > 0
}

function readSlot(raw: unknown, index: number): LlamaSlot {
  const slot = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const id = numberOrNull(slot.id) ?? index
  const processed = numberOrNull(slot.n_prompt_tokens_processed) ?? numberOrNull(slot.n_past) ?? numberOrNull(slot.prompt_n) ?? 0
  const cached = numberOrNull(slot.n_prompt_tokens_cache) ?? 0
  const left = numberOrNull(slot.n_prompt_tokens_left)
  const rawProgress = numberOrNull(slot.prompt_progress)
  const progress = rawProgress === null ? null : rawProgress <= 1 ? rawProgress * 100 : rawProgress
  const decoded = numberOrNull(slot.n_decoded) ?? numberOrNull(slot.predicted_n) ?? 0
  const contextTotal = numberOrNull(slot.n_ctx)
  const processing = slotProcessing(slot, left, rawProgress, decoded)

  let phase: LoadPhase = "idle"
  let progressPercent: number | null = null
  if (processing) {
    const done = processed + cached
    if (left !== null) {
      const total = done + left
      if (left > 0) {
        phase = "prefill"
        progressPercent = total > 0 ? round(clampPercent((done / total) * 100)) : null
      } else {
        phase = "generate"
      }
    } else if (progress !== null) {
      if (progress < 100) {
        phase = "prefill"
        progressPercent = round(clampPercent(progress))
      } else {
        phase = "generate"
      }
    } else if (decoded > 0) {
      phase = "generate"
    } else {
      phase = "prefill"
    }
  }

  return {
    id,
    phase,
    progressPercent,
    tokensGenerated: decoded,
    contextUsed: processing ? processed + decoded : null,
    contextTotal,
  }
}

function unreachable(url: string, error: string): LlamaStats {
  return {
    url,
    reachable: false,
    error,
    models: [],
    slots: [],
    phase: "idle",
    progressPercent: null,
    tokensGenerated: 0,
    tokensPerSecond: null,
    promptTokensPerSecond: null,
    requestsProcessing: null,
    requestsDeferred: null,
    kvCachePercent: null,
    contextUsed: null,
    contextTotal: null,
  }
}

/**
 * Probes llama.cpp servers and caches results briefly, so the 2s GUI poll
 * never hammers the model server, and tracks token counters across calls to
 * derive an instantaneous tokens/second.
 */
export class LlamaProbe {
  private readonly cache = new Map<string, { at: number; value: LlamaStats | undefined }>()
  private readonly inflight = new Map<string, Promise<LlamaStats | undefined>>()
  private readonly speeds = new Map<string, { tokens: number; at: number; speed: number | null }>()

  constructor(private readonly timeoutMs = REQUEST_TIMEOUT_MS) {}

  async probe(configuredUrls: string[], ports: number[] = DEFAULT_PORTS): Promise<LlamaStats[]> {
    const configured = unique(configuredUrls.map(normalizeUrl))
    const auto = unique(ports.map((port) => `http://127.0.0.1:${port}`)).filter((url) => !configured.includes(url))
    const results = await Promise.all([
      ...configured.map((url) => this.one(url, true)),
      ...auto.map((url) => this.one(url, false)),
    ])
    return results.filter((result): result is LlamaStats => result !== undefined)
  }

  private one(url: string, configured: boolean): Promise<LlamaStats | undefined> {
    const cached = this.cache.get(url)
    if (cached && Date.now() - cached.at < RESULT_TTL_MS) {
      // An auto-probed port only shows up when something answers there.
      if (configured || cached.value === undefined || cached.value.reachable) return Promise.resolve(cached.value)
      return Promise.resolve(undefined)
    }
    const running = this.inflight.get(url)
    if (running) return running
    const promise = this.fetchOne(url, configured)
      .then((value) => {
        this.cache.set(url, { at: Date.now(), value })
        return value
      })
      .finally(() => {
        this.inflight.delete(url)
      })
    this.inflight.set(url, promise)
    return promise
  }

  private async fetchOne(url: string, configured: boolean): Promise<LlamaStats | undefined> {
    const [health, props] = await Promise.all([
      requestJson(`${url}/health`, this.timeoutMs),
      requestJson(`${url}/props`, this.timeoutMs),
    ])
    if (!looksLikeLlama(health, props)) {
      if (!configured) return undefined
      return unreachable(url, "unreachable or not a llama.cpp server")
    }

    const [modelsJson, slotsJson, metricsText] = await Promise.all([
      requestJson(`${url}/v1/models`, this.timeoutMs),
      requestJson(`${url}/slots`, this.timeoutMs).catch(() => undefined),
      requestText(`${url}/metrics`, this.timeoutMs),
    ])

    const modelIds: string[] = []
    const data = modelsJson?.data
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (entry !== null && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string") {
          modelIds.push((entry as { id: string }).id)
        }
      }
    }
    // /v1/models is the authoritative list; /props fills in when it is absent.
    if (modelIds.length === 0 && typeof props?.model_alias === "string") modelIds.push(props.model_alias)
    if (modelIds.length === 0 && typeof props?.model_path === "string") modelIds.push(props.model_path)
    const models = unique(modelIds.map(displayModel))

    const slots = Array.isArray(slotsJson) ? slotsJson.map((slot, index) => readSlot(slot, index)) : []
    const metrics = metricsText ? parseMetrics(metricsText) : { values: new Map<string, number>() }
    const metric = (name: string): number | null => metrics.values.get(name) ?? null

    const active = slots.filter((slot) => slot.phase !== "idle")
    const prefill = active.filter((slot) => slot.phase === "prefill")
    const generating = active.filter((slot) => slot.phase === "generate")
    const requestsProcessing = metric("llamacpp:requests_processing")
    let phase: LoadPhase = "idle"
    if (prefill.length > 0) phase = "prefill"
    else if (generating.length > 0) phase = "generate"
    else if (active.length > 0 || (requestsProcessing ?? 0) > 0) phase = "busy"

    const progressValues = prefill.map((slot) => slot.progressPercent).filter((value): value is number => value !== null)
    const progressAverage = average(progressValues)
    const predictedTotal = metric("llamacpp:tokens_predicted_total")
    const promptTotal = metric("llamacpp:prompt_tokens_total")
    const predictedSeconds = metric("llamacpp:tokens_predicted_seconds_total")
    const promptSeconds = metric("llamacpp:prompt_seconds_total")

    const tokensPerSecond = this.speed(`${url}:tokens`, predictedTotal)
    const promptTokensPerSecond = this.speed(`${url}:prompt`, promptTotal)
    const averageTokensPerSecond =
      predictedTotal !== null && predictedSeconds !== null && predictedSeconds > 0 ? predictedTotal / predictedSeconds : null
    const averagePromptTokensPerSecond =
      promptTotal !== null && promptSeconds !== null && promptSeconds > 0 ? promptTotal / promptSeconds : null

    const contexts = slots.map((slot) => slot.contextUsed).filter((value): value is number => value !== null)
    const contextTotals = slots.map((slot) => slot.contextTotal).filter((value): value is number => value !== null)
    const kvCache = metric("llamacpp:kv_cache_usage_ratio")

    return {
      url,
      reachable: true,
      error: null,
      models,
      slots,
      phase,
      progressPercent: progressAverage === null ? null : round(progressAverage),
      tokensGenerated: generating.reduce((sum, slot) => sum + slot.tokensGenerated, 0),
      tokensPerSecond:
        phase === "generate" ? round(tokensPerSecond ?? averageTokensPerSecond ?? 0, 1) : null,
      promptTokensPerSecond:
        phase === "prefill" ? round(promptTokensPerSecond ?? averagePromptTokensPerSecond ?? 0, 1) : null,
      requestsProcessing,
      requestsDeferred: metric("llamacpp:requests_deferred"),
      kvCachePercent: kvCache === null ? null : round(clampPercent(kvCache * 100)),
      contextUsed: contexts.length > 0 ? Math.max(...contexts) : null,
      contextTotal: contextTotals.length > 0 ? Math.max(...contextTotals) : null,
    }
  }

  private speed(key: string, tokens: number | null): number | null {
    if (tokens === null) return null
    const now = Date.now()
    const previous = this.speeds.get(key)
    if (!previous) {
      this.speeds.set(key, { tokens, at: now, speed: null })
      return null
    }
    // Too soon to measure: keep the last value and leave the baseline where it is.
    const seconds = (now - previous.at) / 1000
    if (seconds < 0.5) return previous.speed
    const stale = seconds > SPEED_WINDOW_MS / 1000 || tokens < previous.tokens
    const speed = stale ? null : (tokens - previous.tokens) / seconds
    this.speeds.set(key, { tokens, at: now, speed })
    return speed
  }
}
