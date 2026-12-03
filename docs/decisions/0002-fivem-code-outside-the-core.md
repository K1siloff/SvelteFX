# 0002. FiveM-specific code lives outside the core

**Status:** accepted, 2026-12.

## Context

FiveM pages need things browsers do not: messages from Lua, NUI callbacks, the resource KVP, NUI focus, a game image to blur behind panels, Chromium 103 limits. Putting them in the compiler or runtime would make every upstream synchronisation harder and the core unusable outside FiveM.

## Decision

Anything that knows about NUI, Lua or CitizenFX lives in `@sveltefx/fivem-bridge`, `@sveltefx/kit` or `@sveltefx/vite`, built on the public Svelte API. `scripts/check-boundaries.mjs` fails if those packages import Svelte internals or the compiler.

## Consequences

- The core stays a Svelte 5 that passes upstream's test suite; synchronising with upstream touches only the fork's few marked lines.
- Features must be expressible with public APIs (actions, attachments, stores, `createSubscriber`, snippets). So far all were: router, state, virtual lists, animation, glass, leak detection.
- The bridge works in any page, including React and plain JavaScript ones.
