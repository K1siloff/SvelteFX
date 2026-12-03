# State in a SvelteFX page

## Where a value should live

| Value                                          | Use                                                                                                  | Why                                                                                                                                                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Used by one component                          | `$state` in that component                                                                           | Created and released with it.                                                                                                                                                                                                |
| Sent by Lua, read in the template              | `bridge.store(name, initial)`, or `bridge.on(name, fn, { coalesce: 'frame' })` writing into `$state` | Applied at most once per frame however fast Lua sends.                                                                                                                                                                       |
| A whole state Lua resends (inventory, list)    | `bridge.sync(name, $state target, { key })`                                                          | Only the values that changed are written, so only those parts of the DOM update.                                                                                                                                             |
| Large data replaced whole, never mutated       | `$state.raw`                                                                                         | No proxy per object and no source per property: assigning a new value is one write. In a profile of 500 resent slots, a deep `$state` allocated 213 MB in 60 frames ([runtime-profile.md](architecture/runtime-profile.md)). |
| Answer of a Lua callback                       | `nuiResource(bridge, name)`                                                                          | Loading / error states, cancellation, cache, no stale answer overwriting a newer one, optimistic updates.                                                                                                                    |
| Shared by several screens, changed by the page | `createState(initial, { name })`                                                                     | Selectors, history (undo / redo), middleware, persistence, DevTools.                                                                                                                                                         |
| Must survive a cache wipe or reconnect         | `createState(..., { persist: { storage: kvpStorage(bridge), key } })`                                | Stored in the resource KVP by `sveltefx.lua` (`SvelteFX.enableStorage()`).                                                                                                                                                   |

## Ownership and disposal

- **One owner.** Whoever creates a store, resource, state or handler removes it. A module-level value (created when the page loads) lives as long as the page and needs no cleanup. A value created in a component is released when the component is destroyed.
- **Handlers.** `bridge.on()` returns its remover: return it from `$effect` or `onMount`, or pass `{ signal }`. The bridge reports `kind: 'lifecycle'` when more than 100 handlers pile up on one message.
- **Stores and syncs** created in a component: call `dispose()` (or `stop()` for `sync`) in the component's cleanup. `bridge.dispose()` stops all of them at once, for a page that is torn down entirely.
- **Resources** abort their running request when a newer `load` starts or on `cancel()`: the page stops waiting and ignores the answer (the Lua callback itself still runs to the end). Create one per screen or at module level; a resource holds no listener, so it needs no disposal.
- **States** with `persist`: `dispose()` writes a pending save immediately, so call it before a resource stops if the last change must not be lost.

## Performance

- **Lua side first.** `SvelteFX.queue` batches a tick into one message: fewer messages is the largest saving (see `hud-stack` in the benchmarks).
- **Per frame, not per message.** Several messages within one frame cause one render with `coalesce: 'frame'` (stores, `on`, `sync`). The game can send faster than the screen refreshes; the page should not render faster.
- **Patches over resends.** For large lists, send the whole list once, then single changes (`sync(...).patch(path, value)`). When Lua can only resend everything, `sync` with a `key` still writes only what changed.
- **Immutable values in `createState`.** Change them with `set`, `update` or `patch`; selectors and subscribers compare by reference, and mutating in place skips them.
- **Select narrowly.** `state.select((s) => s.money)` notifies only when `money` changes; a component reading the whole state re-renders on every change.
- **Long lists.** `VirtualList` keeps only the visible rows in the page, with fixed or measured sizes (2000-slot inventory in `examples/kit`, chat history in `examples/phone`).
- **Measure.** The DevTools Profiler shows which components update and how long flushes take; `pnpm bench:nui` compares whole workloads with Svelte and React.
