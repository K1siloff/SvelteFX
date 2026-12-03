# 0005. Batches share empty collections until they write to them

**Status:** accepted, 2026-12. To be proposed upstream; dropped from the fork when upstream has an equivalent.

## Context

FiveM delivers every `SendNUIMessage` as its own browser task. Each task that writes `$state` creates a `Batch`, and each batch allocated about ten `Map` and `Set` objects in its constructor, most of which synchronous updates never use: commit and discard callbacks, pending async work, effects scheduled while not processing, skipped and selected branches. Profiling the NUI benchmark ([runtime-profile.md](../architecture/runtime-profile.md)) showed `Map` constructors as the largest allocator of the official Svelte app in every message-driven scenario (24 MB of 86 MB in `hud-burst`).

## Decision

Six of these collections (`#commit_callbacks`, `#discard_callbacks`, `#pending`, `#unprocessed`, `#skipped_branches`, `#unskipped_branches`) start as one shared empty `Map` or `Set`. The nine places that add to them first replace the shared one with the batch's own. Reading, iterating, `delete` and `clear` behave as on any empty collection, so no other code changes. The change is in `internal/client/reactivity/batch.js`, marked `SvelteFX:`.

`async_deriveds` and `merge_requests` stay as they are: they are written from other modules, and keeping the change inside one file keeps upstream merges simple.

## Consequences

- Behaviour is unchanged: the complete upstream test suite passes, and `packages/svelte/tests/sveltefx/batch.test.ts` checks synchronous batches, branches and forks against the logs upstream's version produces.
- A write that bypassed the replacement would leak into every batch. In development the shared collections throw on `set` / `add`, so such a path fails the test suites instead of corrupting state; the test file proves that removing one replacement is caught.
- Measured on the same runtime before and after, with `benchmarks/nui/profile.mjs` (Svelte app built with SvelteFX): 13–17 % fewer bytes allocated in every scenario where messages arrive one by one (`hud-*`, `inventory-patch`, `inventory-stack`), `Map` allocations almost halved; no change where batches are rare (`inventory-replace`, `open-close`).
- Production runtime output differs from upstream in `batch.js` only; the compiler output is still identical (`compare-compiler.mjs`).
- Upstream merges touching the `Batch` fields or these nine lines may conflict; the conflict is mechanical (keep upstream's change, re-apply the replacement).
