# SvelteFX kit example

A FiveM resource (GTA V Enhanced, Lua 5.5) using `@sveltefx/kit` and `@sveltefx/fivem-bridge`:

- 2000-slot inventory in a virtual grid, sent whole once then patched slot by slot (`bridge.sync`);
- keyboard shop menu, purchase dialog with a validated form, errors raised by Lua shown in the dialog;
- notifications sent from Lua (`SvelteFX.send("notify", ...)`);
- settings saved in the resource KVP (`SvelteFX.enableStorage()`), with undo / redo;
- player info loaded through a cached NUI callback (`nuiResource`);
- in development, the DevTools panel (F2).

## Build

```sh
pnpm install
pnpm --filter sveltefx-example-kit build   # writes dist/ and copies lua/sveltefx.lua
```

Copy the `examples/kit` folder (with `dist/` and `lua/`) into your server's `resources`, `ensure sveltefx-kit`, then type `/sfxkit` in game.

## Develop in a browser

```sh
pnpm --filter sveltefx-example-kit dev
```

Outside FiveM the bridge answers the callbacks with the mocks of `src/bridge.ts`, which behave like `client.lua`.
