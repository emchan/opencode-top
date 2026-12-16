/** Polls one server's stats for as long as a Desktop view is mounted. */
import { createSignal, onCleanup, type Accessor } from "solid-js"

import { describeStatsError, fetchStats, type StatsClient } from "../client"
import type { MachineStats } from "../rpc"
import { REFRESH_MS } from "../util"

export type StatsPoll = {
  stats: Accessor<MachineStats | undefined>
  error: Accessor<string | undefined>
  stop(): void
}

/** Polls every REFRESH_MS. A failed poll keeps the last good sample and sets `error`. */
export function startStatsPoll(client: () => StatsClient | undefined): StatsPoll {
  const [stats, setStats] = createSignal<MachineStats>()
  const [error, setError] = createSignal<string>()
  let busy = false
  let stopped = false

  const tick = async () => {
    if (busy || stopped) return
    const current = client()
    if (!current) {
      setError("No server connected")
      return
    }
    busy = true
    try {
      const next = await fetchStats(current)
      if (stopped) return
      setStats(next)
      setError(undefined)
    } catch (cause) {
      if (!stopped) setError(describeStatsError(cause))
    } finally {
      busy = false
    }
  }

  void tick()
  const timer = setInterval(() => void tick(), REFRESH_MS)
  const stop = () => {
    stopped = true
    clearInterval(timer)
  }
  return { stats, error, stop }
}

/** `startStatsPoll` that stops when the current reactive owner is disposed. */
export function usePoll(client: () => StatsClient | undefined): StatsPoll {
  const poll = startStatsPoll(client)
  onCleanup(poll.stop)
  return poll
}
