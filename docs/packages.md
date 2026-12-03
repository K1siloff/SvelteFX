# Package boundaries and dependency rules

```text
            @sveltefx/create (Node CLI, copies examples/)

page:   @sveltefx/kit ──▶ @sveltefx/fivem-bridge          (no dependency)
             │
             └──▶ svelte (public modules only)      ◀── forked core: packages/svelte
build:  @sveltefx/vite ──▶ vite
```

| Package                  | May import                                                                                                       | Why                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `svelte` (forked core)   | its own modules                                                                                                  | The core never depends on SvelteFX packages: they are built on top of it, and it stays usable outside FiveM.               |
| `@sveltefx/fivem-bridge` | nothing                                                                                                          | Works in any page, Svelte or not (React, plain JS). Its stores follow the store contract without importing `svelte/store`. |
| `@sveltefx/kit`          | `@sveltefx/fivem-bridge`; public Svelte modules (`svelte`, `svelte/animate`, `svelte/easing`, `svelte/store`, …) | Never `svelte/internal` or the compiler: the kit must keep working when the core changes inside.                           |
| `@sveltefx/vite`         | `vite`, `node:*`                                                                                                 | A build-time plugin: nothing of it ends up in the page.                                                                    |
| `@sveltefx/create`       | `node:*`                                                                                                         | Runs with `npm create` before anything is installed.                                                                       |

## Rules

- **Declared means used.** Every package a package imports is in its `dependencies` (bundled with it: the kit's bridge) or `peerDependencies` (provided by the application: `svelte`, `vite`), and everything declared there is imported.
- **One copy of Svelte.** `svelte` is always a peer dependency, never a dependency, so a page has a single runtime: two runtimes would not share reactivity or context.
- **Pay for what you import.** Packages are ES modules with `sideEffects` set, so importing one feature bundles only that feature. Each feature has a size budget.
- **FiveM-specific code stays out of the core.** Anything that knows about NUI, Lua or CitizenFX lives in the bridge, the kit or the Vite plugin. The only core addition is the development-only DevTools hook ([compatibility.md](compatibility.md)).
- **Examples use the public entry points.** `examples/` import packages by name, as an application would, so they also check what is exported.

## Enforced by

| Check                                                             | What it fails on                                                                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`scripts/check-boundaries.mjs`](../scripts/check-boundaries.mjs) | an import outside the table above, an undeclared import, an unused declared package |
| [`scripts/check-treeshake.mjs`](../scripts/check-treeshake.mjs)   | a feature that pulls another one in, a feature over its gzip budget                 |
| ESLint `no_compiler_imports`                                      | compiler code imported by the runtime of the core                                   |

Both scripts run in CI (job `SvelteFX`) and in `pnpm ship`.
