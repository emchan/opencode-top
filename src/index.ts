/**
 * Server part of opencode-top.
 *
 * It runs once per OpenCode server (the desktop sidecar, or a remote server
 * on another machine), samples that machine, and exposes the sample to
 * clients over RPC. The GUI part in `gui.tsx` calls it for every server the
 * app is connected to.
 */
import { Plugin } from "@opencode/plugin"

import { MachineMonitor, readOptions } from "./machine"
import { Top } from "./rpc"

export default Plugin.define({
  id: "opencode-top",
  async setup(ctx) {
    const monitor = new MachineMonitor(readOptions(ctx.options))
    const registration = await ctx.rpc.register(Top, {
      stats: async () => monitor.stats(),
    })
    // Started only after registration, so a failed register does not leave a sampler running.
    monitor.start()

    return async () => {
      monitor.stop()
      await registration.dispose()
    }
  },
})
