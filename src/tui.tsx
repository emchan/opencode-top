/** @jsxImportSource @opentui/solid */
/**
 * TUI part of opencode-top.
 *
 * Adds a `/top` command that opens a live dialog with this machine's stats.
 * The TUI is connected to one server, so this shows that server's machine;
 * the GUI part in `gui.tsx` covers every connected server in Desktop.
 */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { For, Show, createSignal, onCleanup } from "solid-js"

import { describeStatsError, fetchStats } from "./client"
import { formatBytes, llamaPhaseLabel } from "./format"
import type { MachineStats } from "./rpc"
import { REFRESH_MS } from "./util"

const BAR_WIDTH = 20

function bar(percent: number | null): string {
  const filled = percent === null ? 0 : Math.round((Math.min(100, Math.max(0, percent)) / 100) * BAR_WIDTH)
  return "█".repeat(filled) + "░".repeat(BAR_WIDTH - filled)
}

function percent(value: number | null): string {
  return value === null ? "  n/a" : `${value.toFixed(0).padStart(4)}%`
}

function StatsDialog() {
  const context = usePlugin()
  const [stats, setStats] = createSignal<MachineStats>()
  const [error, setError] = createSignal<string>()
  let busy = false

  const refresh = async () => {
    if (busy) return
    busy = true
    try {
      setStats(await fetchStats(context.client))
      setError(undefined)
    } catch (cause) {
      setError(describeStatsError(cause))
    } finally {
      busy = false
    }
  }

  void refresh()
  const timer = setInterval(() => void refresh(), REFRESH_MS)
  onCleanup(() => clearInterval(timer))

  return (
    <box flexDirection="column" gap={1}>
      <text fg={context.theme.text.base}>opencode-top</text>
      <Show when={stats()} fallback={<text>{error() ?? "loading…"}</text>}>
        {(value) => (
          <>
            <text>
              {value().hostname} · {value().platform}/{value().arch}
            </text>
            <text>CPU {bar(value().cpu.percent)} {percent(value().cpu.percent)}</text>
            <text>MEM {bar(value().memory.percent)} {percent(value().memory.percent)}</text>
            <text>
              {"    "}
              {formatBytes(value().memory.usedBytes)} / {formatBytes(value().memory.totalBytes)}
            </text>
            <For each={value().gpus}>
              {(gpu) => (
                <>
                  <text>GPU {bar(gpu.utilizationPercent)} {percent(gpu.utilizationPercent)}</text>
                  <text>GPM {bar(gpu.memoryPercent)} {percent(gpu.memoryPercent)}</text>
                  <text>
                    {"    "}
                    {gpu.name} · {formatBytes(gpu.memoryUsedBytes)} / {formatBytes(gpu.memoryTotalBytes)}
                  </text>
                </>
              )}
            </For>
            <Show when={value().gpus.length === 0 && value().gpuNote}>
              <text>{value().gpuNote}</text>
            </Show>
            <For each={value().llama}>
              {(instance) => (
                <box flexDirection="column">
                  <text>
                    llama.cpp {instance.url} [{llamaPhaseLabel(instance)}]
                  </text>
                  <text>  model: {instance.models.length > 0 ? instance.models.join(", ") : "not reported"}</text>
                  <For each={instance.slots}>
                    {(slot) => (
                      <Show when={slot.phase !== "idle"}>
                        <text>
                          {"  slot "}
                          {slot.id}:{" "}
                          {slot.phase === "prefill"
                            ? `prefill ${slot.progressPercent === null ? "…" : `${slot.progressPercent.toFixed(0)}%`}`
                            : slot.phase === "generate"
                              ? `${slot.tokensGenerated} tokens generated`
                              : "busy"}
                        </text>
                      </Show>
                    )}
                  </For>
                  <Show when={instance.kvCachePercent !== null}>
                    <text>  kv cache: {instance.kvCachePercent?.toFixed(0)}%</text>
                  </Show>
                </box>
              )}
            </For>
          </>
        )}
      </Show>
      <text>esc closes · refreshes every {REFRESH_MS / 1000}s</text>
    </box>
  )
}

export default Plugin.define({
  id: "opencode-top.tui",
  setup(context) {
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "opencode-top.show",
          title: "Machine stats",
          group: "opencode-top",
          palette: true,
          slash: { name: "top" },
          run: () => {
            context.ui.dialog.show(() => <StatsDialog />)
            context.ui.dialog.set({ size: "large", centered: true })
          },
        },
      ],
    }))
  },
})
