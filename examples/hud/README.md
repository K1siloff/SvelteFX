# SvelteFX HUD example

A FiveM resource (GTA V Enhanced, Lua 5.5): the HUD a player sees all the time, fed by Lua at tick rate.

| Part        | What it shows                                                                            |
| ----------- | ---------------------------------------------------------------------------------------- |
| Status      | health, armour (when worn), oxygen under water, voice; a ring blinks when low            |
| Speedometer | speed (km/h or mph) easing between ticks, revs with a redline, gear, fuel, engine damage |
| Compass     | heading strip that turns the short way round, street, crossing and zone                  |

How the data flows:

- Lua sends **only the fields that changed** (`SvelteFX.queue("hud:status", diff, false)`), and everything queued in a tick reaches the page in one `SendNUIMessage`. The page merges them (`bridge.store(name, initial, { mode: 'merge' })`) and applies them at most once per frame.
- The vehicle loop runs every frame while driving and four times a second on foot; status and location five times a second.
- When the page (re)loads, `SvelteFX.onReady` resends everything.
- The HUD never takes the NUI focus. It hides in the pause menu; `/hud` toggles it, `/hudunits` switches km/h and mph (saved in the resource KVP).
- The rings, the speed and the compass follow the kit's `motion` setting: no easing when the player turns animations off.

## Build

```sh
pnpm install
pnpm --filter sveltefx-example-hud build   # writes dist/ and copies lua/sveltefx.lua
```

Copy the `examples/hud` folder (with `dist/` and `lua/`) into your server's `resources` and `ensure sveltefx-hud`: the HUD shows when the resource starts.

## Develop in a browser

```sh
pnpm --filter sveltefx-example-hud dev
```

Outside FiveM, `web/src/bridge.ts` simulates `client.lua`: a drive that accelerates, shifts and brakes, then a dive.

`client.lua` runs in the repository's Lua 5.5 tests (`pnpm test:lua`), with the natives it uses mocked.
