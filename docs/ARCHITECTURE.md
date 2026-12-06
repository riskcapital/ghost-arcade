# Architecture

Ghost Arcade is four layers. Each layer talks only to its neighbours:

```
┌────────────────────────────────────────────────────────────────────┐
│  Editor UI: Svelte 5 + Vite (src/)                                 │
│  Panels, stores, project state, mapping and VJ logic.              │
│  The UI does not render the show. src/lib/sync/ turns project      │
│  state into render core commands.                                  │
└───────────────┬────────────────────────────────────────────────────┘
                │ preload bridge (contextIsolation, sandbox):
                │ invoke/send on an allowlist of channels
┌───────────────┴────────────────────────────────────────────────────┐
│  Electron main process (electron/)                                 │
│  main.js: windows, app lifecycle, the shared IPC context           │
│  ipc/<domain>.cjs: the IPC handlers, one file per domain           │
│  native-renderer-broker.js: owns the render core process           │
│  native/: Node addons (MIDI, Link, NDI, Spout, Syphon, live        │
│  capture, editor preview surface, JS frame ring)                   │
└───────────────┬───────────────────────────────────────┬────────────┘
                │ JSON-RPC over the core's stdio,       │ pairing token
                │ frames through shared textures        │ + credential
┌───────────────┴───────────────────────────┐   ┌───────┴────────────┐
│  ghost-render-core (native-renderer/,     │   │  Phone companion   │
│  Rust, wgpu: Metal / D3D12 / Vulkan)      │   │  server/ws-server  │
│  Compositor, effects, ISF and compute     │   │  .js (default) or  │
│  graphs, 3D stages, output windows and    │   │  phone-server/     │
│  warps, hardware video decode/encode      │   │  (Rust, opt-in):   │
│  (VideoToolbox, Media Foundation), HAP,   │   │  LAN WebSocket +   │
│  NDI/Spout/Syphon out, recording          │   │  HTTP for phones   │
└───────────────────────────────────────────┘   └────────────────────┘
                                                        │ same Wi-Fi
                                                 Phones and tablets
                                                 (browser or the
                                                 native-mobile app)
```

## The layers

**Editor UI (`src/`).** Svelte 5 components in `src/lib/components/` read and write the stores in `src/lib/stores/`. Nothing here draws the show output. `src/lib/sync/nativeRendererSync.ts` watches the stores and sends the render core the commands it needs. The pure translation code (layer snapshots, effect descriptors, graph routes, output geometry, media sources) is in `src/lib/sync/native/`. `src/App.svelte` lays out the editor; the workspace shells are in `src/lib/workspaces/`.

**Main process (`electron/`).**
- `main.js` creates the windows and owns app lifecycle and the state the handlers share.
- `registerIpcHandlers()` builds one context object and passes it to each `electron/ipc/<domain>.cjs` registrar. Each registrar exports `register(ctx)`.
- `preload.cjs` exposes the allowed channels to the editor. `src/lib/security/ipcChannelsMatch.test.ts` keeps the allowlist and the handlers in step.
- Native addons in `electron/native/` cover the platform APIs Node does not have.

**Render core (`native-renderer/`).**
- `ghost-render-core` is a separate process that `native-renderer-broker.js` spawns, restarts and talks to over JSON-RPC on stdio.
- It renders everything and presents the output windows itself.
- Video decodes on the hardware decoder of each platform.
- The editor's preview arrives as a shared texture through a native addon, not as copied pixels.
- A core crash does not take the editor down: the broker restarts the core.

**Phone companion.** The main process starts the LAN server that phones pair with by QR code: `server/ws-server.js`, or the Rust `phone-server/` when `GA_RUST_PHONE_SERVER=1`. Phones run the mobile web app from that server, or the native app in `native-mobile/`. They send control messages that the editor applies like local input. See [remote-pairing.md](remote-pairing.md).

## Where new code goes

| You are adding | Put it in |
|---|---|
| A UI panel or control | `src/lib/components/` (or the feature's own folder under `src/lib/`) |
| App-wide state | a store in `src/lib/stores/` |
| Translation from project state to core commands | `src/lib/sync/native/<domain>.ts`, called from `nativeRendererSync.ts` |
| A main-process IPC handler | `electron/ipc/<domain>.cjs`, plus its channel in `electron/preload.cjs` |
| A main-process subsystem (a protocol, a device) | its own `electron/<name>.cjs` module, used from a registrar |
| Rendering, effects, video, outputs | `native-renderer/src/<subsystem>/` with its own module |
| Phone protocol | `server/ws-server.js` and `phone-server/` together; they speak the same protocol |

Rules of thumb:
- **Keep files under about 800 lines.** This is a soft cap. A file that grows past it should split by domain.
- **Keep new subsystems out of the big files.** `electron/main.js`, `src/App.svelte`, `src/lib/sync/nativeRendererSync.ts`, `src/lib/components/VJModePanel.svelte` and `native-renderer/src/main.rs` are still large. Do not grow them: add a module and call it from there.
- **Keep each change to one layer.** A change that touches the UI, the main process and the core is three commits.
- **The render core owns pixels.** The UI sends descriptions; it does not render frames for output.
