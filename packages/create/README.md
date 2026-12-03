# @sveltefx/create

Creates a FiveM resource (GTA V Enhanced, Lua 5.5) with a Svelte NUI page, from one of the SvelteFX examples.

```sh
npm create @sveltefx my-hud            # once the packages are published
node packages/create/dist/cli.js my-hud --template kit   # from a built clone, today
```

Without a folder, in a terminal, it asks for the folder and the template.

| Template  |                                                                                       |
| --------- | ------------------------------------------------------------------------------------- |
| `minimal` | HUD fed by Lua and a panel calling a Lua callback; the bridge only                    |
| `kit`     | 2000-slot inventory, shop menu, form dialog, notifications, settings saved in the KVP |
| `hud`     | Status rings, speedometer and compass fed by Lua at tick rate, differences only       |
| `phone`   | Smartphone with contacts, messages, bank and settings apps on the router              |

| Option                  |                                                            |
| ----------------------- | ---------------------------------------------------------- |
| `-t, --template <name>` | `minimal` (default), `hud`, `kit` or `phone`               |
| `-n, --name <name>`     | resource name, used by `ensure` (default: the folder name) |
| `--local <path>`        | link the packages of a built SvelteFX clone                |
| `--npm`                 | use the published packages, even when run from a clone     |

The new folder is the example with:

- its resource name in `fxmanifest.lua`, `web/package.json` and the page title;
- `workspace:` dependencies replaced by `link:` paths to the clone (when run from a clone, or with `--local`) or by the published versions, the core installed under the name `svelte` through `npm:@sveltefx/svelte`;
- its own `README.md` and `.gitignore`; `node_modules`, `dist` and `lua` are not copied.

Then:

```sh
cd my-hud/web
pnpm install
pnpm dev     # in a browser, with the mocks of src/bridge.ts
pnpm build   # dist/ and lua/sveltefx.lua for the game
```

The function behind the CLI is exported as `create({ templates, template, target, name, source })`.
