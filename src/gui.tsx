/**
 * GUI part of opencode-top.
 *
 * Contributes a standalone "Machine stats" settings page (one row per
 * connected server), a Machine stats tab in the session side panel, a
 * composer pill with a compact CPU/MEM/GMEM summary, and the `/top` command that
 * opens the settings page. Desktop 2.5.1 never mounts `page: "servers"`
 * sections, so the settings view ships as a page instead.
 */
import { Command, ComposerPill, MenuItem, Panel, Plugin, SettingsPage, type ComposerPillView, type PanelTab } from "@opencode/plugin/gui"

import { ServersSection } from "./gui/servers-section"
import { SessionStats } from "./gui/session-panel"
import { startStatsPoll } from "./gui/poll"
import type { MachineStats } from "./rpc"

function toneFor(cpu: number | null): ComposerPillView["tone"] {
  if (cpu === null) return undefined
  if (cpu >= 90) return "danger"
  if (cpu >= 70) return "warning"
  return "success"
}

/** Highest GPU memory usage across the machine's GPUs, as a pill label. */
function gpuMemoryLabel(stats: MachineStats): string {
  const percents = stats.gpus
    .map((gpu) => gpu.memoryPercent)
    .filter((value): value is number => value !== null)
  if (percents.length === 0) return "n/a"
  return `${Math.max(...percents).toFixed(0)}%`
}

export default Plugin.define({
  setup(ctx) {
    const pill = startStatsPoll(() => ctx.sessions.current()?.server.client)

    const openPanel = () => {
      const session = ctx.sessions.current()
      if (session) ctx.layout.open(`${ctx.id}:main`, session)
    }

    ctx.add(SettingsPage, {
      id: "opencode-top",
      get title() {
        return "Machine stats"
      },
      get entries() {
        return [
          {
            id: "opencode-top",
            title: "Machine stats",
            description: "CPU, GPU, memory and llama.cpp status for every connected server",
            keywords: "cpu gpu memory llama top monitor",
          },
        ]
      },
      render: () => <ServersSection />,
    })

    ctx.add(Command, () => ({
      id: "open",
      title: "Machine stats: open settings",
      group: "opencode-top",
      slash: { name: "top" },
      run: () => ctx.layout.settings("opencode-top"),
    }))

    const mainTab: PanelTab = {
      id: "main",
      get title() {
        return "Machine stats"
      },
      closable: "compact",
      fallback: true,
    }

    ctx.add(Panel, {
      id: "main",
      region: "side",
      mobile: {
        get title() {
          return "Machine stats"
        },
        order: 45,
        kind: "menu",
        icon: "server",
      },
      list: (input) => (input.open.includes("main") ? [mainTab] : []),
      render: (props) => <SessionStats session={props.session} />,
    })

    ctx.add(MenuItem, (): MenuItem => {
      const session = ctx.sessions.current()
      return {
        menu: "session.panel",
        id: "open",
        title: "Machine stats",
        icon: "server",
        opened: !!session && ctx.layout.state(`${ctx.id}:main`, session) !== "closed",
        run: openPanel,
      }
    })

    ctx.add(ComposerPill, {
      id: "stats",
      show: (): ComposerPillView | undefined => {
        const stats = pill.stats()
        if (!stats) return undefined
        const cpu = stats.cpu.percent
        return {
          icon: "server",
          label: `CPU ${cpu === null ? "n/a" : `${cpu.toFixed(0)}%`} · MEM ${stats.memory.percent.toFixed(0)}% · GMEM ${gpuMemoryLabel(stats)}`,
          title: "Machine stats",
          tone: toneFor(cpu),
          rows: [{ id: "open", label: "Open Machine stats panel", run: openPanel }],
        }
      },
    })

    return () => pill.stop()
  },
})
