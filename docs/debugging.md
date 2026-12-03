# Debugging a SvelteFX page

Most of the work happens in a normal browser; the game is for checking what only the game does (focus, real Lua data, performance on the player's machine).

## In a browser (fastest loop)

1. `pnpm --filter <your-page> dev` and open the page. Outside FiveM, `GetParentResourceName` is missing, so the bridge answers `call()` with `bridge.mock.callback` handlers and `bridge.mock.emit` plays Lua's messages (see `src/bridge.ts` in the examples).
2. Create the bridge with `inspect: import.meta.env.DEV` and render `Devtools` in development (F2):

| Tab        | What to look for                                                                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Messages   | Every Lua message with its payload, including those dropped as out of order and those a validator rejected (`invalid`). Messages per second in the header.                                   |
| Calls      | Each NUI callback, its payload, answer or error, and round-trip time.                                                                                                                        |
| States     | Named `createState` values, their last 50 changes with the action that made them, Undo / Redo, and Restore to go back to any change.                                                         |
| Components | The live component tree with source files (needs `installComponentDevtools()` before `mount()`).                                                                                             |
| Profiler   | Record, use the page, then read which components update most, which values (`$state`, `$derived`, stores) made them update, and how long flushes take against the 16.7 ms of a 60 FPS frame. |
| Leaks      | Open and close your menus: listeners, intervals, timers, frames and bridge subscriptions that outlive their component, with the line that created them (needs `installLeakDetection()`).     |

3. Errors the bridge cannot throw to a caller go to `onError` (default `console.error`) with a `kind`:

| `kind`           | Meaning                                                                                                                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event-handler`  | A handler of `on()` threw. Other handlers still ran.                                                                                                                                                             |
| `validation`     | A message failed its validator and was not delivered.                                                                                                                                                            |
| `call` / `ready` | A callback or the ready handshake failed where no caller can catch it.                                                                                                                                           |
| `page`           | An uncaught error or unhandled rejection, seen by `forwardErrors`.                                                                                                                                               |
| `component`      | Reported by the page with `bridge.reportError()`, e.g. by the kit's `ErrorBoundary`.                                                                                                                             |
| `lifecycle`      | Likely bug, reported once per name: more than `maxListeners` (100) handlers for one message, usually a component that calls `on()` on mount and never removes the handler; or a handler added after `dispose()`. |

4. For a component that renders too often, `$inspect.trace()` (Svelte) inside an effect or derived prints which dependency triggered it.

## In the game

- Point `ui_page` at the Vite dev server (`ui_page "http://localhost:5173"`) to get hot reload inside FiveM, and back to `dist/index.html` before shipping.
- With `forwardErrors(bridge)` (all the examples call it), page errors are printed in the F8 console with their first stack frames, next to the Lua errors: no need to open the DevTools to see that something broke. `SvelteFX.onPageError` gets them in Lua too.
- The client console command `nui_devtools` opens Chromium's DevTools for NUI pages: the same Console, Network (NUI callbacks are `fetch` requests to `https://<resource>/<name>`) and Performance panels as in a browser. The in-page `Devtools` panel works there too.
- `restart <resource>` reloads the page and the Lua side together. `sveltefx.lua` releases NUI focus when the resource stops, so a crash or restart does not leave the cursor stuck.
- Reloading only the page (Ctrl+R in `nui_devtools`, or after a CEF crash) keeps the Lua side running: when the new page calls `bridge.ready()`, `sveltefx.lua` tells it whether it is shown (resources that use `SvelteFX.setVisible`), so a page that was open comes back open instead of leaving the focus on an empty screen. Messages sent while it reloaded are lost: send the current state again in `SvelteFX.onReady`, which runs after every page load.
- Messages sent before the page is ready are held by `sveltefx.lua` until `bridge.ready()`; if nothing arrives, check that the page calls it once mounted.
- Escape: the page asks Lua to close (`SvelteFX.onClose`); an open `Dialog` takes Escape first, so Escape closes the dialog, not the whole NUI.

## Tests instead of the game

- `@sveltefx/fivem-bridge/testing`: `createTestBridge()` gives a real bridge wired to an in-memory Lua side (`respond`, `emit`, `calls`, `errors`, `flush`), for component tests with Vitest.
- `pnpm test:lua` runs `sveltefx.lua` and every example's `client.lua` on a Lua 5.5 VM with mocked natives.
