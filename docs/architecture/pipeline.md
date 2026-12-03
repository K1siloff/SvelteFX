# From `.svelte` file to pixels

The path a component takes in a SvelteFX page, from the source file to the DOM updates that follow a Lua message. Paths are relative to `packages/svelte/src`. What happens at each runtime step is in [runtime.md](runtime.md); what the generated code looks like is in [compiled-output.md](compiled-output.md).

```text
build time (Vite + @sveltejs/vite-plugin-svelte)
  App.svelte ── preprocess ──▶ compile() ──────────────────────────────▶ App.svelte.js + App.css
                 (TypeScript,     1-parse ─▶ AST
                  PostCSS…)       2-analyze ─▶ scopes, bindings, runes, CSS usage, warnings
                                  3-transform ─▶ JavaScript AST ─▶ esrap print + source map

run time (NUI page)
  mount(App, { target }) ─▶ root effect ─▶ App($$anchor, $$props)
     clone template ─▶ find nodes ─▶ create sources, deriveds, effects ─▶ append to the DOM
  Lua message ─▶ handler writes $state ─▶ batch ─▶ microtask flush ─▶ effects that read it run ─▶ DOM writes
```

## Build time: `compile()` (`compiler/index.js`)

`compile(source, options)` runs three phases. `compileModule()` does the same for `.svelte.js` / `.svelte.ts` modules without the template; `parse()` stops after phase 1.

### 0. Options and source

- The byte order mark is removed and the compiler state is reset (`compiler/state.js`: filename, warnings, the warning filter).
- `validate_component_options` checks and normalises the compile options; `<svelte:options>` from the file override them per component (`runes`, `css`, `customElement`, `namespace`…).
- Preprocessing (`compiler/preprocess`) is a separate step that the Vite plugin runs first: it hands the compiler plain JavaScript and CSS, plus a source map that `merge_with_preprocessor_map` folds into the final one.

### 1. Parse (`compiler/phases/1-parse`)

- A hand-written parser (`Parser` in `1-parse/index.js`) reads the template with the state functions in `1-parse/state` (`fragment`, `element`, `tag`, `text`).
- `<script>` and expressions in the template are parsed by Acorn (`1-parse/acorn.js`) with the TypeScript plugin; `<style>` by the CSS parser in `1-parse/read/style.js`.
- The result is one AST (`AST.Root`): `fragment` (template), `instance` and `module` (scripts), `css`, `options`. With `lang="ts"`, `remove_typescript_nodes` strips type annotations right after parsing, so the later phases only see JavaScript.
- `parse()` returns this AST (the modern form with `modern: true`); `compile()` attaches it to its result as `ast`.

### 2. Analyse (`compiler/phases/2-analyze`)

- **Scopes** (`phases/scope.js`, `create_scopes`): every declaration of the module script, the instance script and the template (`{#each}` items, snippet parameters, `{@const}`) gets a `Binding` with its kind: `state`, `raw_state`, `derived`, `prop`, `bindable_prop`, `rest_prop`, `snippet`, `normal`… Rune calls (`$state`, `$derived`, `$props`, `$effect`…) are recognised by `get_rune`.
- **Mode**: runes mode is detected (a rune is used, or `runes: true`); otherwise the legacy rules apply (`$:` statements, `export let`, implicit reactivity of top-level `let`).
- **Visitors** (`2-analyze/visitors`, one file per node type): validate usage (errors and warnings from `messages/`), mark which bindings are reassigned or mutated, record which expressions are dynamic, find event attributes that can be delegated, gather each element's attributes for CSS, compute `blockers` for top-level `await`.
- **CSS** (`2-analyze/css`): `analyze_css` reads the stylesheet, `prune` matches each selector against the elements it can apply to, `warn_unused` reports selectors that match nothing. Matched elements get the scoping class (`svelte-<hash>`).
- **Legacy ordering**: `$:` statements are sorted by their dependencies (`order_reactive_statements`).
- Output: a `ComponentAnalysis`, the AST annotated in its `metadata` fields plus tables (bindings, elements, CSS, slot and snippet usage, whether the component uses `$props`, `$$slots`, async…).

### 3. Transform (`compiler/phases/3-transform`)

- `transform_component` picks the target: `client/transform-client.js` (`generate: 'client'`, what NUI pages use) or `server/transform-server.js` (SSR, not used in FiveM).
- The client transform walks the annotated AST with one visitor per node type (`client/visitors`). The main transformations:

| Source                                                        | Generated                                                                                                                                                             |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| static HTML of a block                                        | one `$.from_html('<…>')` (or `from_svg`, `from_mathml`) at module level, cloned per instance; `<!>` marks where a block or component goes                             |
| path to the nodes that change                                 | `$.first_child`, `$.child`, `$.sibling`, `$.only_child` calls, run once per instance                                                                                  |
| `let x = $state(v)` read or written                           | `$.state(v)`, reads become `$.get(x)`, writes `$.set(x, …)` / `$.update(x)`; unreassigned non-reactive bindings stay plain variables                                  |
| `$derived(expr)`                                              | `$.derived(() => expr)`                                                                                                                                               |
| `$props()`                                                    | `$.prop($$props, 'name', flags, fallback)` per prop, or direct `$$props.name` reads when nothing needs the accessor                                                   |
| dynamic text and attributes                                   | `$.template_effect(() => …)`: all the dynamic values of a block in one effect; `set_text` / `set_attribute` skip unchanged values                                     |
| `{#if}`, `{#each}`, `{#await}`, `{#key}`, `<svelte:boundary>` | `$.if`, `$.each`, `$.await`, `$.key`, `$.boundary`: block effects that own their branches                                                                             |
| events                                                        | `onclick` on elements: delegated (`$.delegated` + one `$.delegate([...])` per module); others `$.event`                                                               |
| `bind:`, `use:`, `{@attach}`, `transition:`, `animate:`       | `$.bind_*`, `$.action`, `$.attach`, `$.transition`, `$.animation`                                                                                                     |
| `$effect` / `$effect.pre`                                     | `$.user_effect` / `$.user_pre_effect`                                                                                                                                 |
| component                                                     | `export default function Name($$anchor, $$props)`, with `$.push` / `$.pop` around it when it needs a component context (props accessors, `$effect`, context API, dev) |

- `dev: true` adds what development tools need (listed in [instrumentation.md](instrumentation.md)): source locations of elements, ownership checks, `$inspect`, labels of reactive values, the HMR wrapper.
- **CSS** (`3-transform/css`): `render_stylesheet` prints the scoped stylesheet, with unused rules commented out and `:global` resolved.
- **Printing**: the JavaScript AST is printed by `esrap` with a source map pointing at the `.svelte` file; the Vite plugin returns the code and serves the CSS as a virtual module.

## Run time

1. **Module evaluation**: `import 'svelte/internal/disclose-version'` records the version, `init-operations` caches DOM accessors, each `$.from_html` template is created lazily on first use. `$.delegate([...])` registers the delegated event types.
2. **`mount(App, { target, props })`** (`internal/client/render.js`): creates a root effect (`component_root`) and a top `Boundary`, then calls `App(anchor, props)`. Delegated events start being listened to on the target.
3. **Component function**: `$.push` creates the component context; the template is cloned; sources, deriveds and effects are created in source order. Render and template effects run at once (the DOM is complete when `mount` returns); `$effect` callbacks are queued and run after the DOM is in place. `$.pop` ends the context.
4. **An update** (a Lua message writes `$state`): the write is captured by the current batch, which marks the effects that depend on the value and schedules a flush in a microtask. The flush runs the dirty render effects in tree order (parents before children, so a destroyed branch never updates), then the `$effect`s. Each effect writes only the DOM nodes it owns. Details: [runtime.md](runtime.md).
5. **Destruction** (`{#if}` turning false, `unmount`, `KeepAlive` letting go): the branch's effects run their teardowns, unsubscribe from their dependencies, and the branch's DOM range is removed in one pass (outro transitions first, if any).

## Where SvelteFX differs

The compiler output is identical to upstream at the current base, and this is checked on every push: `scripts/compare-compiler.mjs` compiles 3,041 components (upstream's runtime and snapshot samples, the examples, the kit) with SvelteFX and with the upstream base commit, in production and development mode, and fails on any difference ([results](../../benchmarks/compiler/results.md)); the runtime differs by the development-only DevTools hook and by batches that allocate their internal collections on first use ([../compatibility.md](../compatibility.md)). FiveM-specific behaviour lives in the integration packages, never in the pipeline above: see [decisions](../decisions/README.md).
