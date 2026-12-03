# SvelteFX phone example

A FiveM resource (GTA V Enhanced, Lua 5.5): a phone with three apps, built with `@sveltefx/kit` and `@sveltefx/fivem-bridge`.

| App      | What it shows                                                                                                                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Messages | Contacts from a cached Lua callback (`nuiResource`); a conversation per contact (`/messages/:contact`), messages shown at once while Lua stores them (`resource.optimistic`), replies pushed by Lua (`SvelteFX.send("messages:new", ...)`). |
| Bank     | Balance and history from Lua; a transfer dialog with a validated form (`createForm`), rendered outside the phone frame (`Portal`); the balance changes at once and comes back if Lua refuses.                                               |
| Settings | Wallpaper and clock format saved in the resource KVP (`createState` + `kvpStorage`), with undo / redo.                                                                                                                                      |

The apps are routes (`createRouter`, loaded on first visit), the lists, the bank and the settings stay mounted when left (`RouterView keep`), Backspace goes back, Escape closes the phone. Lua can open an app: `/phone bank`.

## Build

```sh
pnpm install
pnpm --filter sveltefx-example-phone build   # writes dist/ and copies lua/sveltefx.lua
```

Copy the `examples/phone` folder (with `dist/` and `lua/`) into your server's `resources`, `ensure sveltefx-phone`, then press F1 or type `/phone` in game.

## Develop in a browser

```sh
pnpm --filter sveltefx-example-phone dev
```

Outside FiveM the bridge answers the callbacks with the mocks of `web/src/bridge.ts`, which behave like `client.lua`. F2 opens the DevTools.

`client.lua` runs in the repository's Lua 5.5 tests (`pnpm test:lua`).
