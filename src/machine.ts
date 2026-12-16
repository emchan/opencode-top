/**
 * Machine-wide sampling for the server part: CPU, memory and GPU.
 *
 * CPU usage is a delta between two `os.cpus()` snapshots, so the monitor
 * keeps a rolling sample instead of blocking every RPC call.
 */
import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import os from "node:os"
import { promisify } from "node:util"

import type { GpuStats, MachineStats, MemoryStats } from "./rpc"
import { LlamaProbe } from "./llama"
import { clampPercent, numberOrNull, round } from "./util"

const run = promisify(execFile)

const SAMPLE_INTERVAL_MS = 2_000
const FIRST_SAMPLE_DELAY_MS = 300
const GPU_RETRY_MS = 60_000
const MIB = 1024 * 1024

export interface MonitorOptions {
  llamaUrls: string[]
  llamaPorts: number[]
  gpu: boolean
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Busy percentage between consecutive reads of the CPU time counters. */
class CpuMeter {
  private previous: { idle: number; total: number } | undefined

  read(): number | null {
    let idle = 0
    let total = 0
    for (const cpu of os.cpus()) {
      idle += cpu.times.idle
      total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq
    }
    const previous = this.previous
    this.previous = { idle, total }
    if (!previous) return null
    const totalDelta = total - previous.total
    const idleDelta = idle - previous.idle
    if (totalDelta <= 0) return null
    return round(clampPercent((1 - idleDelta / totalDelta) * 100))
  }
}

async function readMemory(): Promise<MemoryStats> {
  const total = os.totalmem()
  try {
    // os.freemem() excludes reclaimable caches on Linux, so prefer MemAvailable.
    const text = await readFile("/proc/meminfo", "utf8")
    const values = new Map<string, number>()
    for (const line of text.split("\n")) {
      const match = /^([^:]+):\s+(\d+)/.exec(line)
      if (match) values.set(match[1], Number(match[2]) * 1024)
    }
    const memTotal = values.get("MemTotal")
    const memAvailable = values.get("MemAvailable")
    if (memTotal && memAvailable !== undefined) {
      const used = memTotal - memAvailable
      return { percent: round(clampPercent((used / memTotal) * 100)), usedBytes: used, totalBytes: memTotal }
    }
  } catch {
    // Not Linux, or /proc is unavailable: fall back to os.
  }
  const available = os.freemem()
  const used = total - available
  return { percent: round(clampPercent((used / total) * 100)), usedBytes: used, totalBytes: total }
}

function gpu(
  index: number,
  name: string,
  vendor: GpuStats["vendor"],
  utilization: number | null,
  usedBytes: number | null,
  totalBytes: number | null,
  temperature: number | null,
): GpuStats {
  const memoryPercent =
    usedBytes !== null && totalBytes !== null && totalBytes > 0 ? round(clampPercent((usedBytes / totalBytes) * 100)) : null
  return {
    index,
    name,
    vendor,
    utilizationPercent: utilization === null ? null : round(clampPercent(utilization)),
    memoryPercent,
    memoryUsedBytes: usedBytes,
    memoryTotalBytes: totalBytes,
    temperatureC: temperature === null ? null : round(temperature),
  }
}

async function readNvidia(): Promise<GpuStats[]> {
  const { stdout } = await run(
    "nvidia-smi",
    [
      "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu",
      "--format=csv,noheader,nounits",
    ],
    { timeout: 2_000, windowsHide: true },
  )
  const gpus: GpuStats[] = []
  for (const line of stdout.trim().split("\n")) {
    if (!line.trim()) continue
    const [index, name, utilization, used, total, temperature] = line.split(",").map((part) => part.trim())
    const usedMiB = numberOrNull(used)
    const totalMiB = numberOrNull(total)
    gpus.push(
      gpu(
        numberOrNull(index) ?? gpus.length,
        name || "NVIDIA GPU",
        "nvidia",
        numberOrNull(utilization),
        usedMiB === null ? null : usedMiB * MIB,
        totalMiB === null ? null : totalMiB * MIB,
        numberOrNull(temperature),
      ),
    )
  }
  return gpus
}

function pick(record: Record<string, unknown>, pattern: RegExp): string | undefined {
  for (const [key, value] of Object.entries(record)) {
    if (pattern.test(key) && (typeof value === "string" || typeof value === "number")) return String(value)
  }
  return undefined
}

async function readAmd(): Promise<GpuStats[]> {
  const { stdout } = await run("rocm-smi", ["--showuse", "--showmeminfo", "vram", "--showtemp", "--json"], {
    timeout: 2_000,
    windowsHide: true,
  })
  const parsed = JSON.parse(stdout) as Record<string, Record<string, unknown>>
  const gpus: GpuStats[] = []
  for (const [card, values] of Object.entries(parsed)) {
    if (!values || typeof values !== "object") continue
    const utilization = numberOrNull(pick(values, /GPU use \(%\)/i))
    const used = numberOrNull(pick(values, /VRAM Total Used Memory \(B\)/i))
    const total = numberOrNull(pick(values, /VRAM Total Memory \(B\)/i))
    const temperature = numberOrNull(pick(values, /Temperature.*\(C\)/i))
    if (utilization === null && used === null && total === null) continue
    gpus.push(gpu(gpus.length, `AMD GPU ${card}`, "amd", utilization, used, total, temperature))
  }
  return gpus
}

async function readGpus(): Promise<{ gpus: GpuStats[]; note: string | null }> {
  try {
    const nvidia = await readNvidia()
    if (nvidia.length > 0) return { gpus: nvidia, note: null }
  } catch {
    // nvidia-smi is missing or there is no NVIDIA driver.
  }
  try {
    const amd = await readAmd()
    if (amd.length > 0) return { gpus: amd, note: null }
  } catch {
    // rocm-smi is missing or there is no AMD driver.
  }
  if (process.platform === "darwin") {
    return { gpus: [], note: "GPU utilization is not exposed on macOS" }
  }
  return { gpus: [], note: "No GPU detected (nvidia-smi and rocm-smi are unavailable)" }
}

/**
 * Keeps a fresh machine sample in memory and answers RPC calls with it.
 * llama.cpp is probed on demand, because it changes far faster than 2s
 * hardware counters and is not part of the hardware sample.
 */
export class MachineMonitor {
  private readonly cpu = new CpuMeter()
  private readonly llama = new LlamaProbe()
  private latest: MachineStats | undefined
  private pending: Promise<MachineStats> | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private gpuResult: { gpus: GpuStats[]; note: string | null } | undefined
  private gpuRetryAt = 0

  constructor(private readonly options: MonitorOptions) {}

  start(): void {
    if (this.timer) return
    void this.sample().catch(() => {})
    this.timer = setInterval(() => {
      void this.sample().catch(() => {})
    }, SAMPLE_INTERVAL_MS)
    // Do not keep the server process alive just for sampling.
    ;(this.timer as unknown as { unref?: () => void }).unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.latest = undefined
    this.pending = undefined
  }

  async stats(): Promise<MachineStats> {
    const sample = this.latest ?? (await this.sample())
    const llama = await this.llama.probe(this.options.llamaUrls, this.options.llamaPorts)
    return { ...sample, llama, sampledAt: new Date().toISOString() }
  }

  /** A machine with no GPU would otherwise spawn nvidia-smi and rocm-smi on every sample. */
  private async gpuStats(): Promise<{ gpus: GpuStats[]; note: string | null }> {
    if (!this.options.gpu) return { gpus: [], note: "GPU sampling is disabled" }
    if (this.gpuResult && Date.now() < this.gpuRetryAt) return this.gpuResult
    this.gpuResult = await readGpus()
    this.gpuRetryAt = this.gpuResult.gpus.length > 0 ? 0 : Date.now() + GPU_RETRY_MS
    return this.gpuResult
  }

  private sample(): Promise<MachineStats> {
    if (this.pending) return this.pending
    this.pending = this.collect().finally(() => {
      this.pending = undefined
    })
    return this.pending
  }

  private async collect(): Promise<MachineStats> {
    let cpuPercent = this.cpu.read()
    if (cpuPercent === null) {
      // First read only establishes the baseline.
      await delay(FIRST_SAMPLE_DELAY_MS)
      cpuPercent = this.cpu.read()
    }
    const memory = await readMemory()
    const gpuResult = await this.gpuStats()
    const load = os.loadavg()
    const stats: MachineStats = {
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      uptimeSeconds: round(os.uptime(), 0),
      sampledAt: new Date().toISOString(),
      cpu: {
        percent: cpuPercent,
        cores: os.cpus().length,
        load1: load[0] === undefined ? null : round(load[0], 2),
        load5: load[1] === undefined ? null : round(load[1], 2),
        load15: load[2] === undefined ? null : round(load[2], 2),
      },
      memory,
      gpus: gpuResult.gpus,
      gpuNote: gpuResult.note,
      llama: [],
    }
    this.latest = stats
    return stats
  }
}

export function readOptions(options: Readonly<Record<string, unknown>>): MonitorOptions {
  const rawLlama = options.llama
  const llamaUrls = (typeof rawLlama === "string" ? [rawLlama] : Array.isArray(rawLlama) ? rawLlama : []).filter(
    (entry): entry is string => typeof entry === "string" && entry.length > 0,
  )
  const rawPorts = options.llamaPorts
  const llamaPorts = (Array.isArray(rawPorts) ? rawPorts : [])
    .map((entry) => numberOrNull(entry))
    .filter((entry): entry is number => entry !== null && entry > 0 && entry < 65_536)
  return {
    llamaUrls,
    llamaPorts: llamaPorts.length > 0 ? llamaPorts : [8080, 8081, 8000],
    gpu: options.gpu !== false,
  }
}
