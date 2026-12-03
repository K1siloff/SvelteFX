# FiveM NUI: targets and constraints

## Supported targets

| Target                                                      | Status                                                                                                                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| FiveM for **GTA V Enhanced**, client scripts in **Lua 5.5** | Supported. `sveltefx.lua` uses Lua 5.5 syntax (`global` declarations).                                                           |
| FiveM for GTA V Legacy (Lua 5.4)                            | Supported with `sveltefx.legacy.lua`, the same bridge without the `global` declarations Lua 5.4 rejects. Tested on a Lua 5.4 VM. |
| RedM, other CitizenFX games                                 | Not tested.                                                                                                                      |

The TypeScript half runs in the NUI page and does not depend on the game build. What differs between the two builds of the game: [runtimes.md](runtimes.md).

### Lua 5.5 in practice

`sveltefx.lua` and the example declare the globals they write and make every other global read-only:

```lua
global SvelteFX      -- the only global this file assigns
global<const> *      -- everything else is read-only: an accidental global is a compile error
```

Client scripts that use the bridge follow the same rule. `local` variables are unaffected.

## How NUI communication works

| Direction     | Lua side                                                         | Page side                                                            | Notes                                                                                                                                                                             |
| ------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lua → page    | `SendNUIMessage(table)`                                          | `window` `message` event, payload in `event.data`                    | Each call is one event, delivered in its own task. The table is serialised to JSON.                                                                                               |
| Page → Lua    | `RegisterNUICallback(name, function(data, cb) … end)`            | `fetch('https://<resource>/<name>', { method: 'POST', body: JSON })` | `cb(value)` becomes the response body. A callback that never calls `cb` leaves the request pending: always set a timeout.                                                         |
| Resource name | `GetCurrentResourceName()`                                       | `GetParentResourceName()`, injected into NUI pages                   | Absent in a normal browser: that is how the bridge detects it is outside FiveM.                                                                                                   |
| Focus         | `SetNuiFocus(hasFocus, hasCursor)`, `SetNuiFocusKeepInput(bool)` | —                                                                    | Only Lua can give or take focus. If a resource stops while it has focus, the player can be left with a cursor and no controls; `sveltefx.lua` releases focus on `onResourceStop`. |

Consequences the bridge is designed around:

- **Messages sent before the page has loaded are lost.** `SvelteFX.send` holds them until the page calls `bridge.ready()`.
- **High-frequency updates cost one event each.** `SvelteFX.queue` sends everything queued in one tick as a single message, and bridge stores render at most once per frame.
- **JSON has no `undefined`, functions or metatables.** A Lua `nil` field is simply absent in the page. Empty Lua tables may arrive as `[]` or `{}`. Validate payloads you depend on (`validators` option).
- **Asset URLs must be relative.** The page is served from `https://cfx-nui-<resource>/…`; a root-absolute `/assets/app.js` resolves outside the resource. `@sveltefx/vite` sets `base: './'` and fails the build on root-absolute URLs.

## Not covered yet

- Behaviour in a running FiveM client has not been verified by an automated test. The Lua half is tested on a real Lua 5.5 VM with the natives mocked, and the page half in Chromium. A test in the game is listed in the roadmap (phase 8).
- The exact Chromium version embedded by FiveM is not pinned here. `@sveltefx/vite` assumes Chromium 103 (`chromium` option): it lowers CSS for it and warns about newer features. Check yours with `navigator.userAgent` in the NUI DevTools and set `chromium` to match.

## Blur behind a panel

`backdrop-filter: blur()` blurs what the page draws behind an element. The game is not part of the page (the page is a transparent layer above it), so in FiveM it blurs nothing. The kit's `glass` reads the game image in WebGL (the `CfxTexture` sequence of `@citizenfx/three`, used by screenshot-basic) and draws frosted or liquid glass under the element: see [the kit README](../../packages/kit/README.md#glass-glass-glass).
