/** The stats RPC call shared by the Desktop and terminal parts. */
import { Top, type MachineStats } from "./rpc"
import { TimeoutError, withTimeout } from "./util"

export const RPC_TIMEOUT_MS = 5_000

/** The part of an OpenCode server client that the stats call needs. */
export type StatsClient = {
  rpc(token: typeof Top): { stats(input: Record<string, never>): Promise<unknown> }
}

export function fetchStats(client: StatsClient): Promise<MachineStats> {
  return withTimeout(client.rpc(Top).stats({}), RPC_TIMEOUT_MS) as Promise<MachineStats>
}

/** Timeouts and network errors are reported as they are. The plugin-missing message only fits a generic failure. */
export function describeStatsError(cause: unknown): string {
  if (cause instanceof TimeoutError) return "Timed out waiting for this server"
  return "Stats unavailable: opencode-top may not be loaded on this server"
}
