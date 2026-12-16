/** The server list of the Machine stats settings page: one row per connected server. */
import { For, Show, createSignal, onCleanup, type JSX } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"

import { describeStatsError, fetchStats } from "../client"
import { formatUptime } from "../format"
import type { MachineStats } from "../rpc"
import { REFRESH_MS } from "../util"
import { StatsView } from "./stats-view"

type Entry = { stats?: MachineStats; error?: string }

export function ServersSection(): JSX.Element {
  const ctx = usePlugin()
  const [entries, setEntries] = createSignal<Record<string, Entry>>({})
  let disposed = false
  let busy = false

  const refresh = async () => {
    if (busy || disposed) return
    busy = true
    const next: Record<string, Entry> = {}
    try {
      await Promise.all(
        ctx.servers.list().map(async (id) => {
          const server = ctx.servers.get(id)
          if (!server) return
          if (!server.connected) {
            next[id] = { error: "Disconnected" }
            return
          }
          try {
            next[id] = { stats: await fetchStats(server.client) }
          } catch (cause) {
            next[id] = { error: describeStatsError(cause) }
          }
        }),
      )
      if (!disposed) setEntries(next)
    } finally {
      busy = false
    }
  }

  void refresh()
  const timer = setInterval(() => void refresh(), REFRESH_MS)
  onCleanup(() => {
    disposed = true
    clearInterval(timer)
  })

  return (
    <ctx.ui.SettingsSection
      title="Connected servers"
      footer={<span>CPU, memory, GPU and llama.cpp load for every connected server. Updates every {REFRESH_MS / 1000}s.</span>}
    >
      <For each={ctx.servers.list()}>
        {(id) => {
          const server = () => ctx.servers.get(id)
          const entry = () => entries()[id]
          const stats = () => entry()?.stats
          return (
            <ctx.ui.SettingsRow
              id={`top-${id}`}
              title={
                <span style={{ display: "inline-flex", gap: "6px", "align-items": "center", "flex-wrap": "wrap" }}>
                  <span
                    style={{
                      width: "7px",
                      height: "7px",
                      "border-radius": "50%",
                      background: server()?.connected ? "#22c55e" : "#ef4444",
                    }}
                  />
                  {server()?.name ?? id}
                  <span style={{ opacity: 0.5, "font-weight": 400, "font-size": "11px" }}>
                    {server()?.builtin ? "local" : (server()?.url ?? "")}
                  </span>
                </span>
              }
              description={
                stats()
                  ? `${stats()!.hostname} · ${stats()!.platform}/${stats()!.arch} · up ${formatUptime(stats()!.uptimeSeconds)}`
                  : (entry()?.error ?? "waiting for the first sample…")
              }
            >
              <Show when={stats()}>{(value) => <StatsView stats={value()} />}</Show>
            </ctx.ui.SettingsRow>
          )
        }}
      </For>
    </ctx.ui.SettingsSection>
  )
}
