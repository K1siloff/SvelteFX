# Development instrumentation and extension points

What exists only in development builds, and where SvelteFX features can attach to the core without changing standard Svelte behaviour.

## Development-only instrumentation

Two switches turn it on, and production builds contain none of it (checked by `scripts/check-production.mjs` on every push):

- **`dev: true`** (compile option, set by `vite dev`): the compiler emits extra calls;
- **`DEV`** (from `esm-env`, true under Vite's development condition): runtime code behind `if (DEV)` is kept, and removed from production bundles.

### What `dev: true` adds to compiled components

Measured on a component with props, `$state`, `$derived`, `$effect`, `$inspect`, a keyed `{#each}` and a `bind:value`: 1,093 characters of output in production, 1,970 in development. The added calls:

| Call                                  | Module (`internal/client/dev`) | Purpose                                                                                          |
| ------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `Component[FILENAME] = 'src/…svelte'` | (compiled code)                | source file of the component, for warnings and tools                                             |
| `$.add_locations(…)`                  | `elements.js`                  | each element's file, line and column (`__svelte_meta`), for DevTools and error messages          |
| `$.add_svelte_meta(…)`                | `elements.js`                  | component and block stack attached to errors                                                     |
| `$.tag(source, 'count')`              | `tracing.js`                   | names `$state` / `$derived` values after their declaration (`$inspect.trace`, SvelteFX profiler) |
| `$.inspect(…)`                        | `inspect.js`                   | `$inspect` (compiled away in production)                                                         |
| `$.log_if_contains_state(…)`          | `console-log.js`               | warns when `console.log` receives a `$state` proxy                                               |
| `$.validate_binding(…)`               | `validation.js`                | checks that `bind:` targets are bindable                                                         |
| `$.check_target(…)`, `$.legacy_api()` | `legacy.js`                    | warn about Svelte 4 component APIs (`$set`, `$on`, `new Component`) used on runes components     |
| `$.hmr(…)` (with `hmr: true`)         | `hmr.js`                       | swaps the component in place when the file changes                                               |

### What `DEV` keeps in the runtime

- **Ownership** (`ownership.js`): warns when a component mutates state it received as a prop without `bind:`.
- **Update traces**: `internal_set` counts writes per source and keeps stack traces after five writes in one flush (or always under `$inspect.trace`), so `effect_update_depth_exceeded` can say where the loop is.
- **Array warnings** (`equality.js`): `indexOf` / `includes` on a `$state` array with a proxied value.
- **Component function on effects** (`effect.component_function`) and on contexts, for stacks and tools.
- **Snippet argument checks** (`validation.js`), **CSS registry** for HMR (`css.js`).
- **SvelteFX DevTools hook** (`sveltefx-devtools.js`, the fork's only runtime addition). When a tool sets `globalThis.__SVELTEFX_DEVTOOLS__`:

| Hook member                           | Called from                                    | Receives                                                                                                                  |
| ------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `component(info)`                     | `push` (`context.js`), each component creation | context, parent context, function, name, file, `alive()`, `owner()` (the component whose code runs)                       |
| `profiling` (boolean)                 | read before each effect                        | timings and causes are only measured while it is true                                                                     |
| `effect(component, duration, causes)` | `update_effect` (`runtime.js`)                 | the component that owns the effect, its run time, and the dependencies whose version changed with their labels and values |
| `flush(duration)`                     | batch processing (`batch.js`)                  | the time of one whole flush                                                                                               |

`@sveltefx/kit` uses it for the Components and Profiler tabs of `Devtools` (`installComponentDevtools`) and for `installLeakDetection`. With no hook set, each call site costs one global read.

## Extension points

Where new SvelteFX features can attach, from the least to the most invasive. A feature should use the first one that works.

1. **Packages on the public API** (`svelte`, `svelte/reactivity`, `svelte/store`, `svelte/transition`, `svelte/attachments`…): everything in `@sveltefx/kit` and `@sveltefx/fivem-bridge`. `scripts/check-boundaries.mjs` enforces that these packages import nothing else from `svelte`.
2. **Component-level hooks of the language**: actions (`use:`), attachments (`{@attach}`), snippets, `<svelte:boundary>` (`onerror`, `transformError` in `mount`), context (`setContext`), `createSubscriber` for external sources. Examples: `glass`, `animated`, `layout`, `VirtualList`.
3. **Build tooling**: compile options (`warningFilter`, `cssHash`, `dev`, `hmr`), preprocessors, the Vite plugin `@sveltefx/vite` (FiveM output paths, `fxmanifest.lua` files). No core change.
4. **Development hook** (`__SVELTEFX_DEVTOOLS__`): for tools that need runtime internals. New members are added behind `DEV` only, documented in the table above and in [../compatibility.md](../compatibility.md).
5. **Core changes** in `packages/svelte`: last resort, under the rules in [../decisions/README.md](../decisions/README.md).
