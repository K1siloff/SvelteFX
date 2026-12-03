# Compatibility policy

## Svelte compatibility

- Standard Svelte 5 components, runes and modules must compile and behave as they do with upstream Svelte at the base recorded in [`UPSTREAM`](../UPSTREAM).
- This is verified, not assumed: the complete upstream test suite (8,660 tests at the current base) runs on every pull request, unchanged, and `scripts/compare-compiler.mjs --check` (CI and `pnpm ship`) fails if the SvelteFX compiler produces anything different from the upstream base commit for any of 3,041 components, in production and development mode ([results](../benchmarks/compiler/results.md)).
- SvelteFX never changes standard Svelte semantics silently. Any intentional difference is listed in the table below with its reason, tests and the version that introduced it.
- Ecosystem tools (`@sveltejs/vite-plugin-svelte`, `svelte-check`, language tools, SvelteKit) resolve the package by the name `svelte`. The forked package keeps that name for this reason (see [versioning.md](versioning.md)).

## Intentional differences from upstream

| Area                              | Difference                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Reason                                                                                                                                            | Since |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Runtime (development builds only) | `push()` (component creation), `update_effect()` and batch processing call a DevTools hook (`internal/client/dev/sveltefx-devtools.js`), passing for each effect the dependencies whose version changed since its last run, and an `owner()` function that returns the component whose code is running, when `globalThis.__SVELTEFX_DEVTOOLS__` is set. Every call site is behind `DEV`: production builds are byte-for-byte unaffected, and nothing changes when no tool sets the hook. | Component tree, update profiler, the values behind each update and leak detection in `@sveltefx/kit` DevTools, which upstream has no API for.     | 0.1   |
| Runtime (all builds)              | Six internal collections of `Batch` (callbacks, pending async work, scheduled effects, skipped branches) start as a shared empty `Map` / `Set` and are created on first write, instead of in the constructor. No behaviour change; the shared ones throw on write in development.                                                                                                                                                                                                        | 13–17 % fewer allocations when updates arrive one task at a time, as NUI messages do ([decision 0005](decisions/0005-lazy-batch-collections.md)). | 0.1   |

Production builds stay free of this instrumentation, and that is checked rather than assumed: `scripts/check-production.mjs` (run by CI and before every push to `main`) looks for the runtime hook, the DevTools panel, the leak detection and the component file names of development compiles in the production build of every example, then builds `examples/kit` in development mode to confirm that each of these markers is found there.

## SvelteFX packages

- `@sveltefx/*` packages follow semantic versioning. While they are `0.x`, a minor version may contain breaking changes; each one is listed in the package changelog with a migration note.
- They work with the forked `svelte` package and, unless their documentation says otherwise, with the upstream `svelte` release the fork is based on.
- The bridge wire format (`PROTOCOL` in `@sveltefx/fivem-bridge`, `SvelteFX.protocol` in `sveltefx.lua`) is versioned separately. A change to the format increments the protocol number; the Lua and TypeScript halves must then be updated together.

## What is public

The public API is what an application can reach without a deep import, and nothing else:

- every export of the entry points in each package's `exports`, and the props of the kit components: all of it is listed in the [API reference](api/README.md), generated from the published declarations, so an export cannot be added or changed without the reference changing in the same commit;
- the Lua functions of `sveltefx.lua` documented in the [bridge README](../packages/fivem-bridge/README.md) (`SvelteFX.send`, `queue`, `register`, `setVisible`, …);
- the options of `sveltefx()` and of `@sveltefx/create`.

Not public, and free to change in any release: files reached by a deep import (`@sveltefx/kit/dist/…`), the DevTools hook `globalThis.__SVELTEFX_DEVTOOLS__` and the data it passes, the message envelope on the wire (covered by the protocol number instead), and the generated `sveltefx.legacy.lua`.

## How public APIs change

| Version      | Patch (`0.1.x`, `1.0.x`) | Minor (`0.x.0`, `1.x.0`)                                        | Major (`x.0.0`)                                                    |
| ------------ | ------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------ |
| `0.x`        | fixes only               | additions; breaking changes, each with a migration note         | —                                                                  |
| `1.0` and on | fixes only               | additions; deprecations (`@deprecated`, shown in the reference) | removals and breaking changes, each deprecated in an earlier minor |

The forked core follows upstream Svelte: its version says which upstream release it is based on, and it changes nothing that upstream does not ([Svelte compatibility](#svelte-compatibility)).

## Supported environments

| Where             | Supported                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Game              | FiveM, GTA V Enhanced, client scripts on Lua 5.5 (`sveltefx.lua`). GTA V Legacy (Lua 5.4) gets the generated `sveltefx.legacy.lua`, tested on a Lua 5.4 VM but not supported in game. |
| NUI browser       | Chromium 103 or later, the default `chromium` of `@sveltefx/vite`; the build warns about features a lower version lacks ([runtimes.md](fivem/runtimes.md))                            |
| Development pages | Current Chrome and Edge, the browsers the tests run in (`vite dev` with the bridge mocks)                                                                                             |
| Build             | Node.js 20 or later, Vite 6 or later (tested with 7)                                                                                                                                  |

This policy applies from the first release (`0.1.0`).
