/** Display formatting shared by the Desktop and terminal parts. Pure functions, no UI imports. */
import type { LlamaStats } from "./rpc"

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "n/a"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

export function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function llamaPhaseLabel(instance: LlamaStats): string {
  if (!instance.reachable) return "UNREACHABLE"
  if (instance.phase === "prefill") {
    return instance.progressPercent === null ? "PREFILL" : `PREFILL ${instance.progressPercent.toFixed(0)}%`
  }
  if (instance.phase === "generate") {
    const speed = instance.tokensPerSecond === null ? "" : ` · ${instance.tokensPerSecond.toFixed(1)} tok/s`
    return `GENERATING ${instance.tokensGenerated} tok${speed}`
  }
  if (instance.phase === "busy") return "BUSY"
  return "IDLE"
}
