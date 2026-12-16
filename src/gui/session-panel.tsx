/** Live machine stats for the session's server, shown in the session side panel. */
import { Show, type JSX } from "solid-js"
import type { MountedSession } from "@opencode/plugin/gui"

import { REFRESH_MS } from "../util"
import { usePoll } from "./poll"
import { StatsView } from "./stats-view"

export function SessionStats(props: { session: MountedSession }): JSX.Element {
  const poll = usePoll(() => props.session.server.client)

  return (
    <div style={{ display: "flex", "flex-direction": "column", gap: "8px", padding: "8px" }}>
      <div style={{ "font-weight": 600 }}>Machine stats</div>
      <Show when={poll.stats()} fallback={<span style={{ opacity: 0.6 }}>{poll.error() ?? "Loading…"}</span>}>
        {(stats) => <StatsView stats={stats()} />}
      </Show>
      <Show when={poll.error() !== undefined && poll.stats() !== undefined}>
        <span style={{ color: "#f59e0b", "font-size": "11px" }}>{poll.error()} (showing last sample)</span>
      </Show>
      <span style={{ opacity: 0.5, "font-size": "11px" }}>
        CPU, memory, GPU and llama.cpp for this session’s server. Updates every {REFRESH_MS / 1000}s.
      </span>
    </div>
  )
}
