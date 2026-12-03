# Architecture overview

SvelteFX has four layers. Only the first one is upstream-derived code.

```text
FiveM NUI (Chromium/CEF)      browser APIs, DOM, CSS, JS                  not part of SvelteFX
SvelteFX core                 packages/svelte                             forked from Svelte 5
CitizenFX integration         packages/fivem-bridge (TS + Lua 5.5)        SvelteFX
                              packages/vite-plugin
Ecosystem                     examples/, benchmarks/nui, future packages  SvelteFX
```

FiveM-specific behaviour lives in the integration packages, never in the compiler or runtime, so the core stays usable outside FiveM and close to upstream.

## Core: `packages/svelte`

| Part                         | Location                                                       | Role                                                                                        |
| ---------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Compiler entry               | `src/compiler/index.js`                                        | `compile`, `compileModule`, `parse`, `preprocess`, `migrate`                                |
| Parse phase                  | `src/compiler/phases/1-parse`                                  | template and script → AST                                                                   |
| Analyse phase                | `src/compiler/phases/2-analyze`                                | scopes, bindings, runes, validation, CSS analysis                                           |
| Transform phase              | `src/compiler/phases/3-transform`                              | AST → client and server JavaScript, scoped CSS                                              |
| Client runtime               | `src/internal/client`                                          | what compiled components call at run time                                                   |
| Reactivity                   | `src/internal/client/reactivity`                               | sources, deriveds, effects, batches (`batch.js`, `deriveds.js`, `effects.js`, `sources.js`) |
| `$state` proxies             | `src/internal/client/proxy.js`                                 | deep reactive objects and arrays, one source per property                                   |
| DOM blocks                   | `src/internal/client/dom/blocks`                               | `{#if}`, `{#each}`, `{#await}`, `<svelte:boundary>`, snippets…                              |
| Templates and DOM operations | `src/internal/client/dom/template.js`, `operations.js`         | static HTML cloned from `<template>` elements                                               |
| Server runtime               | `src/internal/server`                                          | SSR (not used by NUI pages)                                                                 |
| Public modules               | `src/store`, `src/reactivity`, `src/motion`, `src/transition`… | `svelte/store`, `svelte/reactivity`, …                                                      |
| Messages                     | `messages/`                                                    | error and warning texts; `pnpm build` generates `errors.js`/`warnings.js` from them         |

What a compiled component looks like, and what each runtime call costs: [compiled-output.md](compiled-output.md). The whole path from source file to DOM updates: [pipeline.md](pipeline.md). Runtime modules, scheduling, creation and destruction: [runtime.md](runtime.md). Development-only instrumentation and where features attach: [instrumentation.md](instrumentation.md). Where the bytes of a page come from: [output-size.md](output-size.md). Where the runtime spends time and memory: [runtime-profile.md](runtime-profile.md). Why the core is changed the way it is: [decisions](../decisions/README.md).

Upstream's own internal documentation is kept in `documentation/internals`, notably [`reactivity-overview.md`](../../documentation/internals/reactivity-overview.md) for batches, views and forks.

## Integration: `packages/fivem-bridge`

```text
 Lua (client script)                          NUI page (Svelte)
 ───────────────────                          ─────────────────
 SvelteFX.send / queue  ── SendNUIMessage ──▶ window 'message' ─▶ bridge.on / store / sync / visibility
 SvelteFX.register      ◀── fetch POST ────── bridge.call            https://<resource>/<callback>
 sfx:ready, sfx:close, sfx:visible            ready(), visibility()
```

- **Wire format** (protocol 1): `{ __sfx = 1, action, data, seq }`, or `{ __sfx = 1, batch = { … } }` for messages queued during one tick. Plain `{ action, data }` messages from existing resources are accepted too.
- **Ordering**: `seq` increases per message name, so the page drops stale and duplicated messages.
- **Page load**: Lua holds every message until the page calls `bridge.ready()`, so nothing sent during loading is lost.
- **Rendering cost**: stores apply at most one update per frame; `sync` writes only the values that changed, so a resent state does not rebuild the page.

What each package may depend on: [../packages.md](../packages.md).

Details and API: [`packages/fivem-bridge/README.md`](../../packages/fivem-bridge/README.md). Constraints of the NUI environment: [`../fivem/nui.md`](../fivem/nui.md).
