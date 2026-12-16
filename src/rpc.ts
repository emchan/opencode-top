/**
 * The RPC contract shared by the server part, the GUI part and any other
 * client that wants machine stats.
 *
 * The server part registers it, the GUI part calls it on every connected
 * server:
 *
 * ```ts
 * const stats = await server.client.rpc(Top).stats({})
 * ```
 */
import { Rpc } from "@opencode/plugin/rpc"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CpuStats {
  /** Busy CPU percentage over the last sample interval, or null before one exists. */
  percent: number | null
  cores: number
  load1: number | null
  load5: number | null
  load15: number | null
}

export interface MemoryStats {
  percent: number
  usedBytes: number
  totalBytes: number
}

export type GpuVendor = "nvidia" | "amd" | "apple" | "unknown"

export interface GpuStats {
  index: number
  name: string
  vendor: GpuVendor
  /** GPU utilization percentage, or null when the driver does not expose it. */
  utilizationPercent: number | null
  /** Dedicated GPU memory usage percentage, or null. */
  memoryPercent: number | null
  memoryUsedBytes: number | null
  memoryTotalBytes: number | null
  temperatureC: number | null
}

export type LoadPhase = "idle" | "prefill" | "generate" | "busy"

export interface LlamaSlot {
  id: number
  phase: LoadPhase
  /** Percentage of the prompt processed in the prefill phase, or null. */
  progressPercent: number | null
  /** Tokens generated so far in the generation phase. */
  tokensGenerated: number
  contextUsed: number | null
  contextTotal: number | null
}

export interface LlamaStats {
  url: string
  reachable: boolean
  error: string | null
  /** Models the server currently has loaded, from /v1/models and /props. */
  models: string[]
  slots: LlamaSlot[]
  phase: LoadPhase
  /** Prefill completion of the busiest slot, as a percentage. */
  progressPercent: number | null
  /** Tokens generated across the slots that are generating. */
  tokensGenerated: number
  /** Instantaneous generation speed derived from the metrics counter. */
  tokensPerSecond: number | null
  /** Instantaneous prompt processing speed derived from the metrics counter. */
  promptTokensPerSecond: number | null
  requestsProcessing: number | null
  requestsDeferred: number | null
  kvCachePercent: number | null
  contextUsed: number | null
  contextTotal: number | null
}

export interface MachineStats {
  hostname: string
  platform: string
  arch: string
  uptimeSeconds: number
  /** When the sample was taken, ISO 8601. */
  sampledAt: string
  cpu: CpuStats
  memory: MemoryStats
  gpus: GpuStats[]
  /** Why the GPU list is empty, when it is. */
  gpuNote: string | null
  llama: LlamaStats[]
}

// ---------------------------------------------------------------------------
// JSON Schema for the RPC
// ---------------------------------------------------------------------------

const nullableNumber = { anyOf: [{ type: "number" }, { type: "null" }] }
const nullableString = { anyOf: [{ type: "string" }, { type: "null" }] }
const phase = { type: "string", enum: ["idle", "prefill", "generate", "busy"] }

const cpu = {
  type: "object",
  properties: {
    percent: nullableNumber,
    cores: { type: "number" },
    load1: nullableNumber,
    load5: nullableNumber,
    load15: nullableNumber,
  },
  required: ["percent", "cores", "load1", "load5", "load15"],
  additionalProperties: false,
}

const memory = {
  type: "object",
  properties: {
    percent: { type: "number" },
    usedBytes: { type: "number" },
    totalBytes: { type: "number" },
  },
  required: ["percent", "usedBytes", "totalBytes"],
  additionalProperties: false,
}

const gpu = {
  type: "object",
  properties: {
    index: { type: "number" },
    name: { type: "string" },
    vendor: { type: "string", enum: ["nvidia", "amd", "apple", "unknown"] },
    utilizationPercent: nullableNumber,
    memoryPercent: nullableNumber,
    memoryUsedBytes: nullableNumber,
    memoryTotalBytes: nullableNumber,
    temperatureC: nullableNumber,
  },
  required: [
    "index",
    "name",
    "vendor",
    "utilizationPercent",
    "memoryPercent",
    "memoryUsedBytes",
    "memoryTotalBytes",
    "temperatureC",
  ],
  additionalProperties: false,
}

const slot = {
  type: "object",
  properties: {
    id: { type: "number" },
    phase,
    progressPercent: nullableNumber,
    tokensGenerated: { type: "number" },
    contextUsed: nullableNumber,
    contextTotal: nullableNumber,
  },
  required: ["id", "phase", "progressPercent", "tokensGenerated", "contextUsed", "contextTotal"],
  additionalProperties: false,
}

const llama = {
  type: "object",
  properties: {
    url: { type: "string" },
    reachable: { type: "boolean" },
    error: nullableString,
    models: { type: "array", items: { type: "string" } },
    slots: { type: "array", items: slot },
    phase,
    progressPercent: nullableNumber,
    tokensGenerated: { type: "number" },
    tokensPerSecond: nullableNumber,
    promptTokensPerSecond: nullableNumber,
    requestsProcessing: nullableNumber,
    requestsDeferred: nullableNumber,
    kvCachePercent: nullableNumber,
    contextUsed: nullableNumber,
    contextTotal: nullableNumber,
  },
  required: [
    "url",
    "reachable",
    "error",
    "models",
    "slots",
    "phase",
    "progressPercent",
    "tokensGenerated",
    "tokensPerSecond",
    "promptTokensPerSecond",
    "requestsProcessing",
    "requestsDeferred",
    "kvCachePercent",
    "contextUsed",
    "contextTotal",
  ],
  additionalProperties: false,
}

export const Top = Rpc.define({
  id: "opencode-top",
  methods: {
    /** A point-in-time sample of this machine. */
    stats: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          hostname: { type: "string" },
          platform: { type: "string" },
          arch: { type: "string" },
          uptimeSeconds: { type: "number" },
          sampledAt: { type: "string" },
          cpu,
          memory,
          gpus: { type: "array", items: gpu },
          gpuNote: nullableString,
          llama: { type: "array", items: llama },
        },
        required: ["hostname", "platform", "arch", "uptimeSeconds", "sampledAt", "cpu", "memory", "gpus", "gpuNote", "llama"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})
