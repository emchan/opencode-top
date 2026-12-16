/** Machine stats for one server: meters, GPU notes and llama.cpp cards. Shared by the settings page and the session panel. */
import { For, Show, type JSX } from "solid-js"

import { formatBytes, llamaPhaseLabel } from "../format"
import type { LlamaStats, MachineStats } from "../rpc"
import { Meter } from "./meter"

function phaseColor(phase: LlamaStats["phase"], reachable: boolean): string {
  if (!reachable) return "#ef4444"
  if (phase === "generate") return "#22c55e"
  if (phase === "prefill" || phase === "busy") return "#f59e0b"
  return "rgba(127,127,127,0.9)"
}

function PhaseBadge(props: { instance: LlamaStats }): JSX.Element {
  const color = () => phaseColor(props.instance.phase, props.instance.reachable)
  return (
    <span
      style={{
        "font-size": "10px",
        "font-weight": 700,
        "letter-spacing": "0.04em",
        padding: "1px 6px",
        "border-radius": "999px",
        border: `1px solid ${color()}`,
        color: color(),
        "white-space": "nowrap",
      }}
    >
      {llamaPhaseLabel(props.instance)}
    </span>
  )
}

function LlamaCard(props: { instance: LlamaStats }): JSX.Element {
  const context = () => {
    const instance = props.instance
    if (instance.contextTotal === null) return null
    const used = instance.contextUsed ?? 0
    return `ctx ${used}/${instance.contextTotal}`
  }
  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        gap: "3px",
        padding: "6px 8px",
        "border-radius": "6px",
        background: "rgba(127,127,127,0.10)",
        "font-size": "12px",
        "line-height": "16px",
      }}
    >
      <div style={{ display: "flex", "align-items": "center", gap: "8px", "flex-wrap": "wrap" }}>
        <span style={{ "font-weight": 600 }}>llama.cpp</span>
        <span style={{ opacity: 0.5, "font-size": "11px" }}>{props.instance.url}</span>
        <PhaseBadge instance={props.instance} />
      </div>
      <Show when={props.instance.reachable} fallback={<span style={{ opacity: 0.6 }}>{props.instance.error ?? "unreachable"}</span>}>
        <span style={{ overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }}>
          <span style={{ opacity: 0.55 }}>model: </span>
          {props.instance.models.length > 0 ? props.instance.models.join(", ") : "not reported"}
        </span>
        <For each={props.instance.slots}>
          {(slot) => (
            <Show when={slot.phase !== "idle"}>
              <span>
                <span style={{ opacity: 0.55 }}>slot {slot.id}: </span>
                {slot.phase === "prefill"
                  ? `prefill ${slot.progressPercent === null ? "…" : `${slot.progressPercent.toFixed(0)}%`}`
                  : slot.phase === "generate"
                    ? `${slot.tokensGenerated} tokens generated`
                    : "busy"}
              </span>
            </Show>
          )}
        </For>
        <span style={{ opacity: 0.55 }}>
          {[
            context(),
            props.instance.kvCachePercent === null ? null : `kv cache ${props.instance.kvCachePercent.toFixed(0)}%`,
            props.instance.requestsDeferred === null || props.instance.requestsDeferred === 0
              ? null
              : `${props.instance.requestsDeferred} queued`,
          ]
            .filter((part): part is string => part !== null)
            .join(" · ")}
        </span>
      </Show>
    </div>
  )
}

export function StatsView(props: { stats: MachineStats }): JSX.Element {
  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        gap: "6px",
        width: "100%",
        "min-width": "0",
        "max-width": "620px",
        "padding-top": "4px",
      }}
    >
      <Meter
        label="CPU"
        percent={props.stats.cpu.percent}
        detail={`${props.stats.cpu.cores} cores${props.stats.cpu.load1 === null ? "" : ` · load ${props.stats.cpu.load1.toFixed(2)}`}`}
      />
      <Meter
        label="MEM"
        percent={props.stats.memory.percent}
        detail={`${formatBytes(props.stats.memory.usedBytes)} / ${formatBytes(props.stats.memory.totalBytes)}`}
      />
      <For each={props.stats.gpus}>
        {(gpu) => (
          <>
            <Meter label="GPU" percent={gpu.utilizationPercent} detail={gpu.name} />
            <Meter
              label="GPU MEM"
              percent={gpu.memoryPercent}
              detail={`${formatBytes(gpu.memoryUsedBytes)} / ${formatBytes(gpu.memoryTotalBytes)}`}
            />
          </>
        )}
      </For>
      <Show when={props.stats.gpus.length === 0 && props.stats.gpuNote}>
        <span style={{ "font-size": "11px", opacity: 0.5 }}>{props.stats.gpuNote}</span>
      </Show>
      <For each={props.stats.llama}>{(instance) => <LlamaCard instance={instance} />}</For>
    </div>
  )
}
