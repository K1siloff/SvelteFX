# Where the runtime spends time and memory

Findings from profiling the NUI benchmark scenarios: `benchmarks/nui/profile.mjs` runs each scenario under the Chromium CPU profiler and the sampling heap profiler (every allocation counted, collected or not), on unminified builds of the SvelteFX and official Svelte apps. Full tables: [benchmarks/nui/results/profile.md](../../benchmarks/nui/results/profile.md). Times are inflated by profiling; the comparison between apps is what matters.

| Scenario          | JavaScript (ms): SvelteFX / Svelte |     GC (ms) | Allocated (MB) |
| ----------------- | ---------------------------------: | ----------: | -------------: |
| hud-stream        |                         8.6 / 20.2 |  4.2 / 11.9 |     9.2 / 22.1 |
| hud-burst         |                       32.0 / 210.8 | 13.9 / 35.6 |    18.3 / 86.0 |
| hud-stack         |                         6.4 / 29.2 |  5.3 / 11.8 |     8.7 / 22.8 |
| inventory-patch   |                        10.6 / 33.6 |  7.2 / 10.0 |     6.9 / 11.9 |
| inventory-stack   |                        15.6 / 55.1 |   6.3 / 9.0 |     7.1 / 12.2 |
| inventory-replace |                       46.1 / 342.6 |  9.3 / 60.7 |   18.2 / 213.3 |
| open-close        |                        32.9 / 86.2 | 37.2 / 32.4 |    33.1 / 32.5 |

Native and browser time (style, layout, paint, message delivery) is the same for both apps wherever the DOM work is the same (inventory, open/close): there, the page's cost is the browser's, not the framework's.

## 1. Scheduling: one batch per message

FiveM delivers each `SendNUIMessage` as its own task. Every task that writes `$state` creates a `Batch` (`Batch.ensure`) and flushes it in a microtask. A batch allocates about ten `Map` and `Set` objects when it is created (`current`, `previous`, `async_deriveds`, `#commit_callbacks`, `#discard_callbacks`, `#pending`, `#unprocessed`, `#skipped_branches`, `#unskipped_branches`, `merge_requests`) and two more per flush (`batch_values`, `view_cache`), most of which stay empty for synchronous updates.

In `hud-burst` (9,600 messages) the official Svelte app allocates 86 MB, of which `Map` constructors alone account for 24 MB, `#process_step` 10.5 MB and `ensure` 8.2 MB; `Batch`, `#process_step` and `#traverse` are among its five most expensive functions.

- **What SvelteFX does today**: the bridge applies the messages of a frame together (`coalesce: 'frame'`, `bridge.store`) and `sveltefx.lua` sends a tick as one message, so there is one batch per frame instead of one per message: 18 MB allocated instead of 86 MB, 32 ms of JavaScript instead of 211.
- **Proposed core change (not applied)**: create the collections that synchronous updates never touch on first use instead of in the constructor. It changes no behaviour and would help every Svelte app that receives events one task at a time. Per [decision 0002](../decisions/0002-fivem-code-outside-the-core.md) and the compiler/runtime identity checks, it belongs upstream: to be proposed to sveltejs/svelte with these measurements, then merged back. Measured by `profile.mjs` (allocated column of the official app) and `run.mjs` (`hud-stream`, `hud-burst`).

## 2. Allocations: whole states assigned to deep `$state`

`inventory-replace` resends 500 slots every frame. Assigning the new array to a deep `$state` wraps every object in a proxy, and reading its properties in the template creates a source and a dependency record for each one: `get` allocates 87 MB, `update_record` 45 MB, `getOwnPropertyDescriptor` 17 MB, 213 MB in all for 60 frames. `bridge.sync` writes only the ten values that changed into the existing objects: 18 MB, 7× less JavaScript time.

Guidance, in [docs/state.md](../state.md): use `bridge.sync` (or `reconcile`) for states that Lua resends whole, and `$state.raw` for large data that is replaced and never mutated.

## 3. DOM hot paths

- **Text updates** (`set_text` → `set_node_value`): the most expensive runtime function in the official app's HUD scenarios (34 ms in `hud-burst`) because it writes every intermediate value: 9,600 text writes. `set_text` already skips a write when the value is unchanged; what removes the rest is writing once per frame, which the bridge does (2,400 writes, 1.5 ms).
- **Keyed lists** (`inventory-*`): `#traverse` and `#skips` stay under 1 ms; style and layout of the changed rows dominate, equally for both apps.
- **Creation** (`open-close`): `create_effect`, `create_item` and `update_record` dominate, and the garbage collector reclaims the destroyed panel each time (about 33 MB per three runs for both apps). Cost is the same with and without SvelteFX; `KeepAlive` in `@sveltefx/kit` avoids it for panels that reopen often.

## Conclusion

No runtime change is carried by the fork today: the measurable costs are either avoided by the bridge (scheduling, text writes, resent states) or inherent to the browser (style, layout). The one core improvement found (lazy batch collections) is generic, so it goes upstream first.
