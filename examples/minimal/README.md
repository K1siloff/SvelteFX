# SvelteFX minimal example

A complete FiveM resource (GTA V Enhanced, Lua 5.5) with a Svelte NUI page:

- a HUD (health, armour, speed) fed by `SvelteFX.queue`, which only sends changed values and batches them per tick;
- a panel opened with `/sfxdemo`, that calls a Lua callback and closes with Escape, giving the controls back to the game.

## Build

From the repository root:

```sh
pnpm install
pnpm build            # builds svelte and the @sveltefx packages
pnpm build:examples   # builds this page into dist/ and copies lua/sveltefx.lua
```

The folder is then a resource: copy `examples/minimal` into your server's `resources` folder as `sveltefx-minimal` (only `fxmanifest.lua`, `client.lua`, `lua/` and `dist/` are needed) and add `ensure sveltefx-minimal` to `server.cfg`.

## Develop in a browser

```sh
cd examples/minimal/web
pnpm dev
```

Outside FiveM the bridge answers with mocks (`startBrowserMocks` in `src/bridge.ts`), so the page can be built and tested without the game.

## Files

| File                 |                                                              |
| -------------------- | ------------------------------------------------------------ |
| `fxmanifest.lua`     | `ui_page`, files, client scripts                             |
| `client.lua`         | Lua 5.5: callback `demo:greet`, command `/sfxdemo`, HUD loop |
| `web/src/bridge.ts`  | contract, bridge, validator, browser mocks                   |
| `web/src/App.svelte` | HUD and panel                                                |
| `web/vite.config.ts` | `@sveltejs/vite-plugin-svelte` + `@sveltefx/vite`            |
