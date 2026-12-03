# Client runtime

What the client runtime (`packages/svelte/src/internal/client`) is made of, how a change travels through it, and how components are created and destroyed. Upstream documents the concurrency model (batches, views, forks, async) in depth in [`documentation/internals/reactivity-overview.md`](../../documentation/internals/reactivity-overview.md); this page is the map to read it with.

## Modules

| Module                                 | Responsibility                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime.js`                           | `get` (read a signal and record the dependency), `update_reaction` / `update_effect` (run a reaction and swap its dependencies), `is_dirty`, `untrack`, versions            |
| `reactivity/sources.js`                | sources (`$state`): `source`, `state`, `set`, `internal_set`, `update`                                                                                                      |
| `reactivity/deriveds.js`               | deriveds (`$derived`, async deriveds): lazy evaluation, `execute_derived`, `update_derived`                                                                                 |
| `reactivity/effects.js`                | effect creation (`render_effect`, `template_effect`, `block`, `branch`, `user_effect`, roots), teardown, `destroy_effect`, `pause_effect` / `resume_effect` for transitions |
| `reactivity/batch.js`                  | `Batch`: collects writes, marks and schedules effects, flushes them; `flushSync`, `fork`, `eager`                                                                           |
| `reactivity/props.js`, `store.js`      | `$.prop` accessors, store subscriptions (`$store` in components)                                                                                                            |
| `proxy.js`                             | deep `$state` objects and arrays: one source per property, created when first read                                                                                          |
| `context.js`                           | component context (`push` / `pop`), `setContext` / `getContext`, `onMount` / `onDestroy` for legacy APIs                                                                    |
| `render.js`                            | `mount`, `hydrate`, `unmount`, `set_text`                                                                                                                                   |
| `dom/template.js`, `dom/operations.js` | template cloning (`from_html`), node navigation (`first_child`, `sibling`), `append`                                                                                        |
| `dom/blocks/*`                         | one module per block: `if.js`, `each.js` (keyed reconciliation), `await.js`, `key.js`, `boundary.js`, `snippet.js`, `svelte-component.js`, `svelte-element.js`, `html.js`   |
| `dom/elements/*`                       | attributes, classes, styles, events (`events.js`: delegation), bindings, transitions, actions, attachments                                                                  |
| `dom/task.js`                          | microtask queue used by the scheduler                                                                                                                                       |
| `dev/*`                                | development-only helpers: `$inspect`, tracing, ownership, locations, HMR, the SvelteFX DevTools hook ([instrumentation.md](instrumentation.md))                             |
| `error-handling.js`                    | routes errors to the nearest `<svelte:boundary>`                                                                                                                            |

## Signals

Everything reactive is a **signal** with flags (`f`, see `constants.js`) and a write version (`wv`):

- a **source** holds a value (`v`) and the list of reactions that read it (`reactions`);
- a **derived** is both: it reads sources (`deps`) and is read by reactions; it recomputes only when read after one of its dependencies changed;
- an **effect** is a reaction with a function, a parent and children: effects form a tree that mirrors the component and block structure (`root → branch → block → branch → template/render effects…`).

`get(signal)` (in `runtime.js`) returns the value and, when a reaction is running, records the signal as its dependency. When the reaction finishes, `update_dependencies` compares the new dependency list with the previous one and unsubscribes from what it no longer reads: dependencies are dynamic, so an `{#if}` branch that is not shown does not keep its values subscribed.

## A write, from `$state` to the DOM

1. **Write**: `set(source, value)` → `internal_set`. If the value is equal (`===`, see `equality.js`; legacy mutable sources use `safe_equals`, which treats objects as always changed), nothing happens.
2. **Capture**: `Batch.ensure()` returns the current batch, creating one if there is none and queuing its flush in a microtask (`queue_micro_task` in `dom/task.js`). `batch.capture` records the new value and its version.
3. **Mark**: `batch.mark` walks the reactions of the source: deriveds become `MAYBE_DIRTY` (they will check their dependencies' versions when read), effects are scheduled (`batch.schedule`). Nothing runs yet, so writing ten values in a row costs ten marks and one flush.
4. **Flush** (`batch.flush` → `#process` → `#process_step`), in the microtask:
   - the scheduled effects are resolved to the roots they belong to;
   - `#traverse` walks each root's effect tree depth first. Clean branches are skipped whole. Dirty **block and render effects** run immediately, in tree order, so a parent block that destroys a branch runs before the effects inside it would update; `$effect`s are collected;
   - when the DOM is up to date, the collected **user effects** run (`flush_queued_effects`), in tree order;
   - writes made by effects during the flush schedule more work in the same loop; past 1,000 rounds the infinite loop guard raises `effect_update_depth_exceeded` and hands it to the nearest error boundary.
5. **DOM write**: a template effect re-reads its values and writes only what changed (`set_text` compares with the current text, attribute helpers with the last value).

`flushSync()` runs step 4 synchronously. Several batches can exist at once when asynchronous work is pending (`await` in components, `fork`): each has its own view of the values until it commits. That part is upstream's async model, described in the internals document above.

## Deriveds

- Evaluation is lazy: `$derived` runs when read, and again only if `is_dirty` finds a dependency whose version is newer than the derived's.
- A derived with no reader is disconnected (no `CONNECTED` flag): it is not in its sources' reaction lists, and reading it later re-validates it from versions, so deriveds never leak through their sources.
- Values are compared with `===`; a derived that recomputes to the same value does not mark its readers.

## Component creation

`mount` (in `render.js`) creates a root effect and a `Boundary`, then calls the component function inside it. In the component function (see [pipeline.md](pipeline.md)):

1. `$.push(props, runes, fn)` creates the **component context** (`component_context`): parent context, context map, the effects that need the component, and in development the component function (used by `$inspect`, ownership checks and the SvelteFX DevTools hook).
2. The template is cloned and the nodes that change are found once.
3. Sources, deriveds and effects are created. Template, render and block effects run at creation: the DOM is complete when the function returns. `$effect` / `onMount` callbacks are queued for after the DOM is attached.
4. `$.pop()` ends the context; `$.append(anchor, fragment)` inserts the DOM.

Blocks create their content the same way inside **branch** effects: `{#if}` creates one branch per shown alternative, `{#each}` one per item (`each.js` reconciles keyed lists by moving branches, not recreating them).

## Destruction

`destroy_effect(effect)` (in `effects.js`) is the single path for everything that goes away: a component unmounted, an `{#if}` branch hidden, an `{#each}` item removed.

1. The DOM range the effect owns (`effect.nodes.start` … `end`) is removed in one pass, unless an ancestor already removes it.
2. Children are destroyed first (`destroy_effect_children`), depth first.
3. `remove_reactions` unsubscribes the effect from every signal it read.
4. Running transitions are stopped, then the effect's **teardown** runs: the function returned by `$effect`, `onDestroy` callbacks, action and attachment cleanups.
5. Every reference the effect holds (`deps`, `fn`, `nodes`, `ctx`, `teardown`…) is set to `null`, so a destroyed component cannot keep its values or DOM alive.

With outro transitions, `pause_effect` runs the transitions first and destroys when they end; `resume_effect` cancels the pause if the branch is shown again meanwhile.

Leaks therefore come from outside this tree: a listener on `window`, a timer, a bridge subscription that a component adds without removing in its teardown. `installLeakDetection` in `@sveltefx/kit` reports those.

## DOM update paths

| Change                           | Path                                                                                               | DOM work                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| text in the template             | template effect → `set_text`                                                                       | one `nodeValue` write, skipped if unchanged |
| attribute, class, style          | template effect → `set_attribute`, `set_class`, `set_style`                                        | one write per changed value                 |
| `{#if}` condition                | block effect → destroy the old branch, create (or resume) the new one                              | remove one range, insert one fragment       |
| `{#each}` items                  | block effect → `reconcile` in `each.js`: items matched by key, out-of-place runs stashed and moved | moves only the items whose order changed    |
| an item's value inside `{#each}` | the item's own effects (items are sources)                                                         | as for text and attributes                  |
| `bind:value`, events             | element listeners; delegated events have one listener per event type on the root                   | none until a value changes                  |

## SvelteFX changes

- **Development builds**: the DevTools hook in `dev/sveltefx-devtools.js`, called from `push`, `update_effect` and batch processing. See [instrumentation.md](instrumentation.md).
- **All builds**: batches share empty collections until they write to them, which cuts allocations when every message is its own task ([decision 0005](../decisions/0005-lazy-batch-collections.md), measured in [runtime-profile.md](runtime-profile.md)).

Both are listed in [../compatibility.md](../compatibility.md).
