# Generated code and bundle size

Where the JavaScript of a SvelteFX page comes from, and what can be made smaller. Numbers from `node scripts/analyze-output.mjs` on the four examples ([results](../../benchmarks/output-size/results.md)): each one built for production with source maps, every minified byte attributed to its source.

## What a page is made of

| Example | JS (min / gzip) | Svelte runtime | `@sveltefx/kit` | `@sveltefx/fivem-bridge` | page code |
| ------- | --------------: | -------------: | --------------: | -----------------------: | --------: |
| minimal |  58.6 / 22.9 KB |           70 % |             0 % |                     24 % |       7 % |
| hud     |  69.1 / 27.0 KB |           64 % |             2 % |                     20 % |      13 % |
| kit     | 125.1 / 47.5 KB |           40 % |            40 % |                     11 % |       8 % |
| phone   | 121.1 / 49.9 KB |           45 % |            26 % |                     11 % |      14 % |

- **Svelte runtime** (41 to 55 KB minified, depending on the features a page uses): tree-shaken by the bundler, so a page without transitions or `{#await}` does not carry them. It is upstream's runtime plus one allocation change in `Batch` ([decision 0005](../decisions/0005-lazy-batch-collections.md)); on the same application it is 14.9 kB gzip against 15.0 kB for the npm release ([NUI benchmark](../../benchmarks/nui/results/latest.md)).
- **Kit**: only what a page imports. `minimal` imports nothing from it and carries nothing; `hud` takes 1.5 KB.
- **Bridge**: the same 13.9 KB minified in every example. See below.
- **Page code**: the components and modules of the page itself.

## The page's own components

Compiled alone for the client in production mode, the examples' components split as follows:

| Part of the output                                       | Share   |
| -------------------------------------------------------- | ------- |
| HTML templates (`$.from_html`), cloned per instance      | 12–18 % |
| references to runtime helpers (`$.get`, `$.set_text`…)   | 11–13 % |
| imports                                                  | 3–8 %   |
| everything else: the page's own logic, handlers, effects | 64–74 % |

The helper references shrink further in the bundle: Rollup turns `import * as $` into named imports and the minifier renames them. What remains is mostly the page's own code, which the compiler reproduces as written. Templates are already minimal HTML (whitespace collapsed, static parts hoisted to module level).

## The bridge: a fixed 13.9 KB

`createBridge` returns one object that holds every method, so the bundler keeps all of them, used or not:

| Source in `@sveltefx/fivem-bridge` | Minified bytes | Needed by every page?                                                |
| ---------------------------------- | -------------: | -------------------------------------------------------------------- |
| `bridge.js` (core)                 |          8,239 | yes: events, callbacks, stores, visibility                           |
| `reconcile.js`                     |          2,023 | only for `bridge.sync` (whole-state updates from Lua)                |
| `forward.js`                       |          1,153 | only with `forwardErrors` (imported explicitly, already tree-shaken) |
| `errors.js`                        |            631 | yes: typed errors                                                    |
| `inspector.js`                     |            506 | only with `inspect: true` (development)                              |
| `scheduler.js`                     |            421 | yes: one render per frame                                            |
| `validate.js`                      |            405 | only with `validators`                                               |
| `store.js`, `env.js`               |            481 | yes                                                                  |

**Considered and not done for 0.1:** moving `sync`, the inspector and validation out of the bridge object into separate functions (`syncState(bridge, …)`, `inspect(bridge)`, a `validators` adapter) would spare pages that do not use them about 2.9 KB minified, roughly 1 KB gzip, for a page like `minimal`. The API review before the first release kept one object: `validators` and `inspect` are options of the typed contract, every method is found from `bridge.`, and 1 KB gzip is read from the resource folder, not downloaded. It can still be done later as an addition (new functions, the methods deprecated first, [compatibility.md](../compatibility.md)).

## Compile-time optimisations

SvelteFX's compiler output is identical to upstream's, and `scripts/compare-compiler.mjs` fails the push otherwise ([decision 0002](../decisions/0002-fivem-code-outside-the-core.md)). A compile-time optimisation is therefore proposed upstream rather than carried in the fork, unless it is specific to NUI. None of the measurements above points to a NUI-specific one: the generated code is dominated by the page's own logic, which the compiler reproduces as written. The runtime-side gains found by profiling are in [runtime-profile.md](runtime-profile.md).
