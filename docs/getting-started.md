# Getting started

From nothing to a Svelte NUI page running in FiveM (GTA V Enhanced, Lua 5.5) in about ten minutes. For an existing resource, see [migration.md](migration.md) instead.

## 1. Requirements

| Tool         | Version                                                          |
| ------------ | ---------------------------------------------------------------- |
| Node.js      | 20 or later                                                      |
| pnpm         | 9 or later                                                       |
| FiveM server | GTA V Enhanced build; client scripts run on Lua 5.5 (no setting) |

## 2. Get SvelteFX

The packages are not on npm yet. Until they are, build them from a clone, anywhere outside your server:

```sh
git clone https://github.com/K1siloff/SvelteFX
cd SvelteFX
pnpm install
pnpm build
```

## 3. Create a resource

Create it directly in your server's `resources` folder. The new resource depends on the packages of the clone (`link:` paths): after updating and rebuilding the clone, build the resource again to use them.

```sh
node packages/create/dist/cli.js <server>/resources/my-hud --template minimal
```

| Template  | What you get                                                                          | Command in game |
| --------- | ------------------------------------------------------------------------------------- | --------------- |
| `minimal` | HUD fed by Lua and a panel calling a Lua callback; the bridge only                    | `/sfxdemo`      |
| `hud`     | Status rings, speedometer and compass fed by Lua at tick rate                         | `/hud`          |
| `kit`     | 2000-slot inventory, shop menu, form dialog, notifications, settings saved in the KVP | `/sfxkit`       |
| `phone`   | Smartphone with contacts, messages, bank and settings apps                            | `/phone`        |

Run without arguments, the CLI asks for the folder and the template. All options: [`@sveltefx/create`](../packages/create/README.md).

## 4. Develop in a browser

```sh
cd <server>/resources/my-hud/web
pnpm install
pnpm dev
```

The page opens in a regular browser with hot reload. There is no Lua there: `startBrowserMocks()` in `web/src/bridge.ts` answers the callbacks and sends fake messages, so the whole UI can be built without starting the game.

## 5. Build and start it in game

```sh
pnpm build
```

This writes `dist/` (the page) and `lua/sveltefx.lua` (the Lua half of the bridge) into the resource. Add `ensure my-hud` to `server.cfg`, or run `refresh` then `ensure my-hud` in the server console, and use the template's command in game.

After a change: `pnpm build`, then `ensure my-hud` again. Only the page changed? `nui_devtools` (client console) and Ctrl+R reload it without restarting the resource.

## How the resource fits together

```text
my-hud/
├── fxmanifest.lua      ui_page "dist/index.html", client_scripts { "lua/sveltefx.lua", "client.lua" }
├── client.lua          your Lua: sends messages, answers callbacks, shows the UI
├── dist/               built page (generated)
├── lua/sveltefx.lua    Lua half of the bridge (generated)
└── web/
    ├── vite.config.ts  svelte() + sveltefx({ outDir: '../dist' })
    └── src/
        ├── bridge.ts   the contract: every message and callback, typed; browser mocks
        ├── main.ts     mounts the app, forwards page errors to F8, calls bridge.ready()
        └── App.svelte
```

Every exchange between Lua and the page is declared once, in `web/src/bridge.ts`:

```ts
export interface Contract extends BridgeContract {
	events: { 'hud:update': Partial<Hud> }; // Lua → page
	callbacks: { 'demo:greet': { request: { name: string }; response: { message: string } } }; // page → Lua
}
export const bridge = createBridge<Contract>();
```

| Lua (`client.lua`)                         | Page (Svelte)                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| `SvelteFX.send("hud:update", data)`        | `bridge.on('hud:update', handler)`, `bridge.store('hud:update', initial)` |
| `SvelteFX.queue(name, data)` (once a tick) | the same, delivered as one message per tick                               |
| `SvelteFX.register("demo:greet", fn)`      | `await bridge.call('demo:greet', { name })`                               |
| `SvelteFX.setVisible(true)`, `onClose(fn)` | `bridge.visibility()`; Escape closes and releases the focus               |

Names and payloads are checked by TypeScript on the page side; add `validators` to `createBridge` to check them at run time too. Messages sent by Lua before the page loaded are held until `bridge.ready()`.

## When something does not work

- Page errors appear in the F8 console (`forwardErrors(bridge)` in `main.ts`), next to the Lua errors.
- `nui_devtools` opens Chromium's DevTools on the page: Console, Network (each `call` is a `fetch` to `https://my-hud/<name>`), Performance.
- The build warns about CSS and JavaScript that the NUI browser does not support, with file and line. It assumes Chromium 103: check yours with `navigator.userAgent` in the `nui_devtools` console and set `sveltefx({ chromium })` if it differs.
- More: [debugging.md](debugging.md).

## Next

- [API reference](api/README.md): everything the packages export.
- [`@sveltefx/fivem-bridge`](../packages/fivem-bridge/README.md): messages, stores, `sync` of large state, callbacks, validation, testing without the game.
- [`@sveltefx/kit`](../packages/kit/README.md): resources, persistent state, virtual lists, menus, dialogs, router, glass, motion, DevTools panel.
- [State management](state.md): which tool for which state.
- The examples in [`examples/`](../examples) are complete resources.
