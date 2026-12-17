# opencode-top

> **Warning: AI-generated, for educational use only. Not for production.**
> This plugin was written with AI assistance and has not been security-reviewed or tested at production scale.
> It reads hardware counters and probes local HTTP endpoints. Use it to learn how OpenCode plugins work, not as a
> monitoring tool you depend on.

A machine monitor for OpenCode servers. It shows CPU, memory, GPU and llama.cpp status in OpenCode Desktop and in the
terminal UI.

## What it shows

| Where | What |
| --- | --- |
| Desktop: **Machine stats** settings page | One row per connected server, refreshed every 2s |
| Desktop: session side panel, **Machine stats** tab | Stats for the session's server (open from the **+** menu) |
| Desktop: composer pill | Compact `CPU x% · MEM y% · GMEM z%` summary (GPU memory is the highest across GPUs, or `n/a`); click for the panel |
| Desktop and terminal: `/top` | Desktop opens the settings page; the terminal opens a live dialog |

Metrics per machine:

| Metric | Source |
| --- | --- |
| CPU % (plus cores and load average) | `os.cpus()` deltas on that machine |
| Memory % (used / total) | `MemAvailable` on Linux, `os.freemem()` elsewhere |
| GPU % and GPU memory % | `nvidia-smi` or `rocm-smi`, per GPU |

When a [llama.cpp](https://github.com/ggml-org/llama.cpp) server is reachable from the OpenCode server, the stats also
show the loaded model(s), prefill/generation phase, tokens/second, KV cache usage and queued requests.

## Screenshots

Composer pill, above the prompt:

![Composer pill showing CPU and memory](docs/screenshots/composer-pill.png)

Side panel tab, opened from the **+** menu:

![Machine stats side panel tab](docs/screenshots/side-panel.png)

Terminal /top dialog:

![Terminal /top dialog](docs/screenshots/terminal-top.png)

Settings page, one row per connected server:

![Machine stats settings page](docs/screenshots/settings-servers.png)

## Requirements

- OpenCode **2.5.x**. Desktop 2.5.1 was the target.
- The plugin must be loaded on every server you want stats for. A server without it shows
  "opencode-top may not be loaded on this server".
- GPU sampling supports NVIDIA (`nvidia-smi`) and AMD (`rocm-smi`). On macOS only CPU and memory are shown.
- For llama.cpp stats, its HTTP API must be reachable from the OpenCode server.

## Install

1. Install dependencies and build the Desktop bundle (`dist/gui-experimental.cjs` must be a prebuilt CommonJS file):

   ```sh
   cd opencode-top
   bun install      # or npm install
   bun run build    # or npm run build
   ```

2. Add the plugin to `opencode.jsonc` on every machine:

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["/absolute/path/to/opencode-top"]
   }
   ```

3. In Desktop, open **Settings** and find **Machine stats**, or run `/top`. In the terminal UI, run `/top`.

## Configuration

Options are passed per plugin entry:

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-top",
      "options": {
        "llama": ["http://127.0.0.1:8080"],
        "llamaPorts": [8080, 8081],
        "gpu": true
      }
    }
  ]
}
```

| Option | Default | Meaning |
| --- | --- | --- |
| `llama` | `[]` | llama.cpp server URLs to probe. |
| `llamaPorts` | `[8080, 8081, 8000]` | Local ports probed for llama.cpp when no URL is given. |
| `gpu` | `true` | Set `false` to skip GPU sampling. |

Configure each machine in its own OpenCode config. The server part reads the options of the server it runs on.

## Known limitations

- Desktop 2.5.1 does not mount plugin sections on **Settings > Servers** (`page: "servers"`). The stats therefore live
  on a standalone settings page.
- Desktop reads plugin GUI bundles at startup and may miss a plugin that is still activating. If the Machine stats
  entries disappear after a restart, remove and re-add the plugin entry in `opencode.jsonc`, or click **Reload** on
  the plugin in **Settings > Extensions > Plugins**.
- Stats are sampled by the server, so a remote server only reports its own machine.

## Layout

```
opencode-top/
├── src/
│   ├── index.ts              server part: starts the sampler, registers the RPC
│   ├── rpc.ts                RPC contract (JSON Schema) and shared types
│   ├── client.ts             shared stats RPC call with timeout and error text
│   ├── machine.ts            CPU / memory / GPU sampling
│   ├── llama.ts              llama.cpp probing, slot phases, metrics
│   ├── format.ts             display formatting shared by Desktop and terminal
│   ├── util.ts               numeric helpers, timeout, refresh interval
│   ├── tui.tsx               terminal part: /top command with a live dialog
│   ├── gui.tsx               Desktop part: settings page, panel, pill, commands
│   └── gui/
│       ├── poll.ts           per-view polling with cleanup
│       ├── stats-view.tsx    meters and llama.cpp cards
│       ├── servers-section.tsx  settings page: one row per server
│       ├── session-panel.tsx    side panel tab
│       └── meter.tsx         meter component
├── dist/gui-experimental.cjs prebuilt Desktop bundle
├── LICENSE
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## Development

```sh
bun run typecheck   # tsc --noEmit
bun run build       # rebuilds dist/gui-experimental.cjs
```

## License

MIT. See [LICENSE](LICENSE).
