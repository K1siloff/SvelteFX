# 0003. DevTools reach runtime internals through a development-only hook

**Status:** accepted, 2026-12.

## Context

A component tree, an update profiler that says which values caused an update, and leak detection that names the component that left a listener behind all need runtime information the public API does not expose: when a component is created and by which parent, how long each effect runs, which dependencies changed, which component's code is running. Upstream offers no API for these, and the official Svelte DevTools extension cannot run inside a FiveM NUI frame.

## Decision

The runtime calls a hook, `globalThis.__SVELTEFX_DEVTOOLS__`, from three places: `push` (component creation), `update_effect` (effect timing and causes) and batch processing (flush timing). The calls live in `internal/client/dev/sveltefx-devtools.js`; every call site is behind `DEV` and marked `// SvelteFX:`. The hook's contract is documented in [instrumentation.md](../architecture/instrumentation.md), and the difference is listed in [compatibility.md](../compatibility.md).

## Consequences

- Production builds are unchanged byte for byte (decision 0004 checks it).
- With no tool installed, a development page pays one global read per call site.
- `@sveltefx/kit` builds its DevTools on this hook without importing Svelte internals.
- Upstream merges touching `push`, `update_effect` or `Batch#process` may conflict on the marked lines; the logic stays in the fork's own file.
