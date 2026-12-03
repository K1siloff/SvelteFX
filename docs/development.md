# Development environment

## Requirements

| Tool                    | Version                                               | Used for                                                 |
| ----------------------- | ----------------------------------------------------- | -------------------------------------------------------- |
| Node.js                 | 20 or later (tested with 26)                          | build, tests, benchmarks                                 |
| pnpm                    | 10 (the version in `package.json` → `packageManager`) | workspace                                                |
| Python                  | 3.10 or later with `lupa` ≥ 2.5 (`pip install lupa`)  | tests of the Lua half of the bridge on a real Lua 5.5 VM |
| Chromium for Playwright | `pnpm playwright install chromium`                    | browser tests and NUI benchmarks                         |

FiveM itself is not needed to develop or test SvelteFX. Pages built with it run in a regular browser with mocks (see [`@sveltefx/fivem-bridge`](../packages/fivem-bridge/README.md)).

## First setup

```sh
git clone https://github.com/K1siloff/SvelteFX
cd SvelteFX
pnpm install
pnpm build
pnpm playwright install chromium
node scripts/upstream-sync.mjs     # adds the read-only upstream remote
```

### Windows

- Line endings: generated files are written with LF. With the Windows default `core.autocrlf=true`, a fresh build shows every generated file as modified. Use `git config core.autocrlf false` in this repository, then `git rm --cached -r . && git reset --hard` once to refresh the working tree.
- Scripts that set environment variables inline (`NODE_ENV=production node …`) need Git Bash, not PowerShell or `cmd`.

## Commands

| Command                          | What it does                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm build`                     | builds `svelte` and every `@sveltefx/*` package                                                           |
| `pnpm test`                      | the upstream suites plus the SvelteFX project (`packages/*/test`)                                         |
| `pnpm test:lua`                  | runs `sveltefx.lua` on a Lua 5.5 VM with mocked FiveM natives                                             |
| `pnpm -r check`                  | type checks                                                                                               |
| `pnpm lint`                      | ESLint and formatting                                                                                     |
| `pnpm check:boundaries`          | what each package may import ([packages.md](packages.md))                                                 |
| `pnpm check:treeshake`           | per-feature bundles and their gzip budgets (after `pnpm build`)                                           |
| `pnpm build:examples`            | builds the examples (`minimal`, `hud`, `kit`, `phone`) into ready-to-start FiveM resources                |
| `pnpm pack:examples`             | zips each built example into `release/<resource>.zip`, for the GitHub release                             |
| `pnpm ship`                      | validates the current commit like CI (build, types, lint, tests, Lua, examples), then pushes it to `main` |
| `pnpm bench:nui`                 | SvelteFX vs Svelte vs React on NUI workloads; writes `benchmarks/nui/results/`                            |
| `pnpm bench:overhead`            | cost of the bridge alone, page and Lua 5.5; writes `benchmarks/nui/results/overhead.md`                   |
| `pnpm bench`                     | upstream runtime micro-benchmarks                                                                         |
| `node scripts/upstream-sync.mjs` | upstream status and merge (see [upstream.md](upstream.md))                                                |

## New resource from a template

From a built clone, `@sveltefx/create` copies one of the examples into a new resource whose packages are linked to the clone:

```sh
pnpm build
node packages/create/dist/cli.js ../my-hud --template kit   # minimal | hud | kit | phone
cd ../my-hud/web && pnpm install && pnpm build
```

`--npm` writes the published versions instead (`svelte` aliased to `@sveltefx/svelte`), for when the packages are on npm.

## Release cycle

Work is committed in small, finished steps. Each step is validated with `pnpm ship`, which pushes it to `main` only when everything CI checks passes locally; CI then runs again on `main`. `SHIP_SKIP_TESTS=1 pnpm ship` skips the test suite for documentation-only commits.

## Where things are

See [architecture/overview.md](architecture/overview.md).
