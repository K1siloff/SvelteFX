<p align="center">
	<img src="assets/sveltefx-header.png" alt="SvelteFX, creator tools by Silent" width="100%" />
</p>

# SvelteFX

**Next-generation UI technology for the CitizenFX ecosystem.**

SvelteFX is an independent UI framework for FiveM and the wider CitizenFX ecosystem, built by directly forking and evolving the Svelte 5 codebase.

Rather than wrapping the official Svelte runtime with a collection of external packages, SvelteFX develops its own version of the compiler, runtime, reactivity layer, and developer tooling on top of Svelte 5.

The goal is to preserve what makes Svelte powerful—compiled components, fine-grained reactivity, and direct DOM updates—while building a more complete framework and a first-class development experience for FiveM NUI.

> **SvelteFX is an independent community project. It is not an official Cfx.re or FiveM product.**

---

## What works today

| Package                                           | What it gives you                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`packages/svelte`](packages/svelte)              | The Svelte 5 compiler and runtime, forked at the upstream commit recorded in [`UPSTREAM`](UPSTREAM) and verified by the complete upstream test suite. Two changes, both listed in [`docs/compatibility.md`](docs/compatibility.md): a development-only hook that feeds the component tree and profiler of the DevTools, and batches that allocate their internal collections on first use (13–17 % fewer allocations for message-driven pages). Compiler output is identical to upstream. |
| [`@sveltefx/fivem-bridge`](packages/fivem-bridge) | Typed Lua ⇄ NUI communication: events (optionally applied once per frame), callbacks with timeouts and cancellation, runtime validation, per-frame stores, `sync` for states Lua resends whole, visibility and focus, page-ready handshake, browser mocks, inspector, and `createTestBridge` for tests. Its Lua 5.5 half is `lua/sveltefx.lua`.                                                                                                                                           |
| [`@sveltefx/kit`](packages/kit)                   | NUI toolkit on top of the bridge: async data from Lua callbacks (cancellation, cache, stale-answer protection, optimistic updates), state with selectors, undo/redo and persistence in the resource KVP, typed router with guards and lazy pages, `KeepAlive`, `Portal`, virtual list/grid, keyboard menu, dialog, notifications, forms with Standard Schema, transitions that follow a player motion setting, and an in-page DevTools panel with component tree and profiler.            |
| [`@sveltefx/vite`](packages/vite-plugin)          | Vite plugin that builds a page FiveM can load (relative paths, and a build error on URLs that would not load in NUI).                                                                                                                                                                                                                                                                                                                                                                     |
| [`@sveltefx/create`](packages/create)             | Creates a new resource from one of the examples below (`create-sveltefx my-hud --template kit`), renamed and with its dependencies resolved.                                                                                                                                                                                                                                                                                                                                              |
| [`examples/minimal`](examples/minimal)            | A complete resource: HUD, a panel calling Lua, Escape to close.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [`examples/kit`](examples/kit)                    | A complete resource using the kit: 2000-slot inventory, shop menu and settings in `KeepAlive` tabs, purchase dialog, notifications from Lua, settings in the KVP, DevTools with component tree and profiler.                                                                                                                                                                                                                                                                              |
| [`examples/hud`](examples/hud)                    | A player HUD fed by Lua at tick rate: status rings, speedometer easing between ticks, compass; Lua sends only the fields that changed.                                                                                                                                                                                                                                                                                                                                                    |
| [`examples/phone`](examples/phone)                | A phone resource: messages with optimistic sending and replies from Lua, a bank app with transfers, settings in the KVP; routes loaded on first visit and kept mounted, dialog through a `Portal`.                                                                                                                                                                                                                                                                                        |
| [`benchmarks/nui`](benchmarks/nui)                | SvelteFX against official Svelte and React on FiveM workloads, with published raw results.                                                                                                                                                                                                                                                                                                                                                                                                |

```lua
-- client.lua (Lua 5.5)
SvelteFX.register("inventory:use", function(data)
    return { used = UseItem(data.slot) }
end)
SvelteFX.queue("hud:speed", speed) -- batched: one message per tick
```

```svelte
<script lang="ts">
  import { bridge } from './bridge';

  const speed = bridge.store('hud:speed', 0); // at most one update per frame
  const use = (slot: number) => bridge.call('inventory:use', { slot }, { timeout: 5000 });
</script>

<p>{$speed} km/h</p>
```

### Compared with React

What a FiveM NUI page gets without adding libraries:

|                                                              | SvelteFX                                                                        | React 19                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Lua ⇄ page messages and callbacks, typed and validated       | bridge                                                                          | none                                                                |
| Updates applied at most once per frame                       | bridge (`coalesce: 'frame'`, stores, `sync`)                                    | automatic batching, no per-frame limit                              |
| Async data with cancellation, cache, stale-answer protection | `nuiResource` / `createResource`                                                | `use()` + Suspense, no cache or cancellation                        |
| Optimistic updates                                           | `resource.optimistic`                                                           | `useOptimistic`                                                     |
| Global state, selectors, undo/redo, persistence              | `createState` (KVP, survives cache wipes)                                       | context / `useSyncExternalStore`, no history or persistence         |
| Routing with typed paths, guards, lazy pages                 | `createRouter` + `RouterView`                                                   | none                                                                |
| Keep hidden screens mounted                                  | `KeepAlive`, `RouterView keep`                                                  | `<Activity>` (also pauses effects)                                  |
| Portals                                                      | `Portal`                                                                        | `createPortal`                                                      |
| Forms with schema validation                                 | `createForm` (Standard Schema)                                                  | form actions, no schema validation                                  |
| Transitions and animations                                   | Svelte built-ins, kit `slideFx` / `popFx` / `flipFx` following a player setting | none stable (`<ViewTransition>` is experimental)                    |
| Springs, gestures, drag, layout animations (Framer Motion)   | kit `animate`, `animated`, `draggable`, `layout` (3 to 6 KB each)               | none (Framer Motion is a separate library, about 34 KB)             |
| Scoped CSS                                                   | Svelte built-in                                                                 | none                                                                |
| Blur and liquid glass over the game                          | kit `glass`: WebGL reading the game image                                       | none (CSS `backdrop-filter` cannot see the game)                    |
| Error boundaries                                             | `<svelte:boundary>`, kit `ErrorBoundary` with Retry                             | class components                                                    |
| Page errors in the game console                              | `forwardErrors` prints them in F8                                               | none (CEF DevTools only)                                            |
| Virtual list (measured sizes, chat), menu, dialog, toasts    | kit                                                                             | none                                                                |
| Component tree and profiler                                  | in-page DevTools (works inside FiveM)                                           | browser extension (not in NUI), or the standalone app over a socket |
| Leaks of destroyed components                                | listeners, timers, frames, bridge subscriptions, with the line that made them   | `<StrictMode>` runs effects twice, without naming the leak          |
| Test helpers                                                 | `createTestBridge` (in-memory Lua side)                                         | `act()`, nothing for Lua                                            |
| New project with its Lua side                                | `create-sveltefx` (three templates)                                             | `create-vite` (web page only)                                       |
| Concurrent rendering priorities                              | not covered                                                                     | `useTransition`, `useDeferredValue`                                 |

New here: [`docs/getting-started.md`](docs/getting-started.md) goes from a clone to a page running in game. Everything the packages export: [API reference](docs/api/README.md). Create a resource with [`@sveltefx/create`](packages/create), or start with [`examples/minimal`](examples/minimal), then the [bridge documentation](packages/fivem-bridge/README.md), then [`examples/kit`](examples/kit) and the [kit documentation](packages/kit/README.md). Development setup: [`docs/development.md`](docs/development.md); debugging: [`docs/debugging.md`](docs/debugging.md); state patterns: [`docs/state.md`](docs/state.md); package boundaries: [`docs/packages.md`](docs/packages.md). Moving an existing NUI (React or Svelte): [`docs/migration.md`](docs/migration.md); GTA V Enhanced and Legacy: [`docs/fivem/runtimes.md`](docs/fivem/runtimes.md).

## Measured performance

Main-thread time while each scenario runs, in ms (median of 11 runs in headless Chromium; lower is better). Each scenario ends by checking that the page shows exactly the expected final state. **SvelteFX runtime only** is the Svelte app of the benchmark, file for file, built with the SvelteFX compiler and runtime but without the bridge: it isolates what the fork itself changes.

| Scenario                                                     | SvelteFX  | SvelteFX runtime only | Svelte 5.60.0 | React 19.3.1 |
| ------------------------------------------------------------ | --------- | --------------------- | ------------- | ------------ |
| HUD, 8 fields, 1 message each per frame                      | **161.4** | 164.1                 | 168.7         | 197.4        |
| HUD, 4 messages per field per frame                          | **205.7** | 244.0                 | 253.5         | 313.2        |
| HUD, full stack (each app gets what its Lua side sends)      | **79.3**  | 93.8                  | 90.9          | 125.1        |
| Inventory, 4 slot patches per frame                          | 257.6     | **251.1**             | 257.2         | 310.6        |
| Inventory patches, full stack (each app gets what Lua sends) | **236.9** | 243.7                 | 237.1         | 286.8        |
| Inventory of 500 slots resent whole every frame              | **70.0**  | 131.9                 | 144.6         | 74.8         |
| 100-row panel opened/closed every frame                      | 206.7     | 215.0                 | **198.9**     | 201.1        |
| JS bundle of the benchmark app, gzip (kB)                    | 19.6      | **14.9**              | 15.0          | 68.1         |
| Mounted after navigation (ms)                                | 12.9      | **11.6**              | 11.8          | 24.5         |

Ahead of Svelte and React where the bridge has something to do: updates applied at most once per frame (`hud-burst`: 2,400 DOM writes instead of 9,600, 19 % less main-thread time than Svelte, 34 % less than React), `sveltefx.lua` batches a tick into one message (`hud-stack`: 13 % less than Svelte, 37 % less than React), and `sync` writes only the values that changed (`inventory-replace`: twice as fast as Svelte, ahead of React with memoised rows). The SvelteFX app writes HUD values straight into `$state` with `bridge.on(..., { coalesce: 'frame' })`, like the Svelte app does, without stores. Against React, SvelteFX is ahead in every scenario but `open-close`, a tie.

Ties (medians within run-to-run variation, ranges overlapping): `inventory-patch` and `inventory-stack` against Svelte, `open-close` and mount time against Svelte and React. For `open-close`, a separate run of that scenario alone with 21 runs gives SvelteFX 203.1, runtime only 202.5, Svelte 206.1 and React 205.8 ms: within 2 % of each other.

The runtime alone performs like npm Svelte in time and allocates less: one allocation change in `Batch` ([decision 0005](docs/decisions/0005-lazy-batch-collections.md)) cuts 13–17 % of the bytes allocated when messages arrive one by one ([profile](benchmarks/nui/results/profile.md): 72 MB instead of 87 MB in `hud-burst`), so the garbage collector runs less often during long sessions. It is also slightly smaller, 14.9 kB gzip against 15.0, with upstream fixes merged after the 5.60.0 release. Its compiler output is identical to upstream at the same commit ([compiler comparison](benchmarks/compiler/results.md)).

Not ahead of Svelte: the bundle of the full SvelteFX app. Its extra 4.6 kB gzip is the bridge (validation, typed calls, timeouts, mocks, `sync`, inspector), which a bare `message` listener does not have; [output-size.md](docs/architecture/output-size.md) shows where those bytes go. Each app is built with the same Vite settings. Absolute times vary between runs with the load of the machine (this run was slower overall than earlier ones); compare apps within one run.

Environment: AMD Ryzen 7 9800X3D 8-Core Processor, Windows_NT 10.0.26300 (x64), Chromium 151.0.7922.34 (headless, Playwright), Node v26.11.1. Full tables, min–max ranges, script and layout times: [`benchmarks/nui/results/latest.md`](benchmarks/nui/results/latest.md); raw data: [`latest.json`](benchmarks/nui/results/latest.json); method: [`benchmarks/nui/run.mjs`](benchmarks/nui/run.mjs). Run it yourself with `pnpm bench:nui`.

### Cost of the bridge itself

Measured apart from any rendering ([`results/overhead.md`](benchmarks/nui/results/overhead.md), `pnpm bench:overhead`):

- **Page**: `bridge.on`, `bridge.store`, validation and coalescing add about 0.1–0.15 µs per message over a bare `message` listener, while the browser itself takes about 4–5 µs to deliver each `postMessage`. A tick batched by `SvelteFX.queue` costs 0.11 µs per field on the page against 0.4 µs for one message per field, and one delivery instead of eight.
- **Callbacks**: `bridge.call` (envelope, timeout, cancellation) adds about 1–3 µs per call to a bare `fetch`, against callbacks that take milliseconds to come back from Lua in game.
- **Lua 5.5**: `SvelteFX.send` costs about 0.1 µs more per message than a direct `SendNUIMessage`, `SvelteFX.queue` about 0.2 µs more, and turns 8 `SendNUIMessage` calls into 1 (341 bytes of JSON instead of 8 messages of 392 bytes in all). What FiveM spends per `SendNUIMessage` (encoding, trip to the browser process) cannot be measured outside the game.

### Long sessions

A NUI page stays open for hours while menus open and close. `pnpm bench:soak` drives the production build of [`examples/phone`](examples/phone) as Lua does: 500 cycles, 4,000 page changes by `router:navigate` messages two frames apart (transitions cut short), 500 incoming messages with their notifications, a conversation page (a measured, reverse `VirtualList`) created and destroyed twice per cycle. After a forced garbage collection, from cycle 50 to cycle 550 ([`results/soak.md`](benchmarks/nui/results/soak.md)):

- DOM nodes: 586 → 586. JS event listeners: 64 → 64.
- Objects of the page (heap snapshots compared): +9 objects, +4 KB.
- JS heap: +0.33 MB, all of it code V8 optimized meanwhile (+338 KB of compiled functions and engine tables).

Every step is checked to show its page, and the run fails if nodes, listeners or page objects grow. The same run with one `window.addEventListener` left in the conversation page ends with +120 listeners and +1,120 DOM nodes: the forgotten listener keeps every destroyed page alive. The kit's [leak detection](packages/kit/README.md) names that line during development.

---

## Contents

- [What works today](#what-works-today)
- [Measured performance](#measured-performance)
- [Vision](#vision)
- [Why a Svelte 5 fork](#why-a-svelte-5-fork)
- [Project goals](#project-goals)
- [Architecture](#architecture)
- [Core technology](#core-technology)
- [Framework capabilities](#framework-capabilities)
- [CitizenFX and FiveM integration](#citizenfx-and-fivem-integration)
- [Performance strategy](#performance-strategy)
- [Compatibility strategy](#compatibility-strategy)
- [Repository structure](#repository-structure)
- [Development roadmap](#development-roadmap)
- [Benchmarking](#benchmarking)
- [Contributing](#contributing)
- [Project status](#project-status)
- [License and attribution](#license-and-attribution)

---

## Vision

SvelteFX aims to become a complete UI technology for building modern, responsive, and maintainable interfaces in FiveM.

It is not intended to be just another component library, UI kit, or wrapper around Svelte.

The project evolves the underlying Svelte 5 codebase directly and develops the tools and platform integrations needed to make it a complete framework.

The long-term vision is to provide:

- An evolved Svelte-based compiler.
- An optimized and extensible runtime.
- Fine-grained reactive state management.
- A consistent component and lifecycle model.
- Built-in asynchronous UI patterns.
- Robust error handling and recovery.
- Integrated developer tools and performance profiling.
- First-class TypeScript support.
- Typed communication between Lua and NUI.
- FiveM-specific tooling and development workflows.

**The principle: keep Svelte's compilation-first foundations, improve the technology where evidence justifies it, and build the ecosystem around real FiveM development needs.**

---

## Why a Svelte 5 fork

SvelteFX starts from a direct fork of Svelte 5 because the project's ambition goes beyond adding utilities around the official framework.

A direct fork gives the project control over the parts of the technology that define how applications are compiled and executed.

This includes:

- Compiler transformations and generated output.
- Runtime behavior.
- Reactive scheduling and update propagation.
- Component initialization and destruction.
- DOM creation and update operations.
- Development diagnostics.
- Framework-level instrumentation.

This does **not** mean every feature should be rewritten or that every optimization belongs in the runtime.

SvelteFX will retain upstream Svelte functionality wherever it remains suitable. Changes to the compiler or runtime must have a clear use case, tests, and measurable benefits.

### Forking principles

1. **Keep upstream foundations:** preserve Svelte 5 behavior unless a deliberate change is required.
2. **Make focused changes:** avoid large rewrites without benchmarks or technical evidence.
3. **Track upstream:** regularly review and integrate relevant upstream Svelte changes.
4. **Protect compatibility:** document intentional differences and test existing Svelte patterns.
5. **Separate platform features:** keep FiveM-specific functionality isolated from general UI capabilities where possible.
6. **Measure improvements:** performance claims must be supported by reproducible benchmarks.

---

## Project goals

### 1. Evolve the core

Develop an enhanced compiler and runtime while preserving Svelte's compilation-based architecture and fine-grained reactivity.

### 2. Complete the framework experience

Provide first-class solutions for state management, asynchronous interfaces, error handling, forms, routing, testing, and debugging.

### 3. Make FiveM a first-class target

Make communication between Lua and NUI safer, typed, observable, and easier to maintain.

### 4. Make performance measurable

Build benchmarks and profiling tools that identify actual bottlenecks instead of relying on assumptions.

### 5. Keep the ecosystem modular

Allow developers to use the core framework without being forced to include every optional package.

---

## Architecture

SvelteFX is organized into four major layers.

```text
┌──────────────────────────────────────────────────────┐
│                    SvelteFX Ecosystem                 │
│                                                      │
│  Router · Forms · State · Async UI · UI Components   │
│  Testing · DevTools · Profiler · Integrations        │
├──────────────────────────────────────────────────────┤
│                    SvelteFX Core                     │
│                                                      │
│  Compiler · Runtime · Reactivity · Components       │
│  Lifecycle · DOM Operations · Diagnostics           │
├──────────────────────────────────────────────────────┤
│                  CitizenFX Integration               │
│                                                      │
│  Lua Bridge · NUI Callbacks · Events · Resource API  │
│  State Synchronization · FiveM Tooling               │
├──────────────────────────────────────────────────────┤
│                FiveM NUI / Chromium (CEF)             │
│                                                      │
│             Browser APIs · DOM · CSS · JS            │
└──────────────────────────────────────────────────────┘
```

The core framework should remain usable outside FiveM where practical. FiveM-specific behavior belongs in dedicated integrations rather than being hardcoded into generic compiler and runtime behavior.

---

## Core technology

### SvelteFX Compiler

The compiler is based on the Svelte 5 compiler and is evolved as part of this fork.

Planned areas of work:

- Inspect and document the existing compiler pipeline.
- Preserve standard Svelte component syntax and semantics where possible.
- Improve diagnostics and actionable error messages.
- Add framework-specific compile-time analysis where justified.
- Investigate generated-code size and execution cost.
- Add optional development instrumentation.
- Support production output that excludes development-only code.
- Maintain compiler regression tests.

Compiler optimizations must preserve observable application behavior. Generated code should be compared against the upstream baseline using correctness tests and benchmarks.

### SvelteFX Runtime

The runtime remains based on Svelte 5.

Potential areas of investigation:

- Reactive update scheduling.
- Dependency tracking and invalidation.
- Component initialization and teardown.
- DOM update paths.
- Event and subscription cleanup.
- Development instrumentation.
- Error propagation and recovery hooks.
- Memory and lifecycle diagnostics.

Changes should be incremental. The project should not replace working Svelte mechanisms simply to make the implementation look different.

### Reactivity

SvelteFX will build on Svelte 5's Runes and reactive model.

Planned capabilities:

- Predictable reactive state patterns.
- Derived state utilities.
- Selective subscriptions.
- Debugging of reactive dependencies.
- State snapshots and inspection.
- Optional transaction or batching APIs, if they provide a demonstrable benefit.
- Clear lifecycle and disposal behavior.

The objective is to extend the existing model, not to introduce a competing reactivity system without a strong technical reason.

---

## Framework capabilities

The following capabilities are planned. They are not considered implemented until they have working code, tests, and documentation.

### State management

A first-class state package designed around SvelteFX reactivity.

Planned features:

- Local and global stores.
- Derived selectors.
- Typed state.
- Middleware and instrumentation.
- Persistence adapters.
- State snapshots.
- State history.
- Optional time-travel debugging.
- Subscription lifecycle management.
- External state synchronization.

### Component architecture

Tools for building reusable and complex component systems.

Planned features:

- Compound component patterns.
- Headless component primitives.
- Context-based dependency sharing.
- Dynamic component utilities.
- Svelte 5 snippets and composition patterns.
- Reusable lifecycle utilities.
- Consistent component contracts.
- Accessibility-focused primitives.

SvelteFX should use native Svelte capabilities when they already solve the problem. New abstractions should address concrete gaps rather than duplicate existing APIs.

### Error handling

A framework-level error handling system.

Planned features:

- Consistent error propagation.
- Component or subtree-level fallback strategies where technically supported.
- Async error handling.
- Error reporting hooks.
- Recovery strategies.
- Development diagnostics.
- Error boundaries or boundary-like APIs, designed to fit SvelteFX lifecycle and rendering semantics.

### Asynchronous UI

A consistent approach to asynchronous data and interface states.

Planned features:

- Loading, success, and error states.
- Async resource helpers.
- Request cancellation.
- Race-condition protection.
- Cache adapters.
- Data preloading.
- Lazy-loaded modules and components.
- Transition coordination.
- Suspense-like composition patterns where they fit the framework architecture.

### Routing

An optional routing package for multi-view NUI applications.

Planned features:

- Route definitions.
- Nested routes.
- Parameters and query strings.
- Navigation guards.
- Lazy-loaded routes.
- Route-level loading and error states.
- History and navigation adapters.
- Optional FiveM-friendly navigation behavior.

### Forms and validation

A form system designed for complex interfaces.

Planned features:

- Typed form models.
- Field-level and form-level validation.
- Synchronous and asynchronous validators.
- Dirty, touched, valid, and submitting states.
- Error mapping.
- Schema validation adapters.
- Accessible form primitives.

### UI component ecosystem

An optional component package for common interface patterns.

Potential components:

- Dialogs and modals.
- Notifications and toasts.
- Dropdowns and menus.
- Tooltips and popovers.
- Tabs and navigation.
- Data tables.
- Virtualized lists.
- Drag-and-drop primitives.
- Command palettes.
- Form controls.
- Inventory-oriented primitives.
- Animation and transition utilities.

Components should be independently importable, themeable, accessible, and tree-shakeable.

---

## Developer experience

Developer experience is part of the framework, not an afterthought.

### SvelteFX DevTools

Planned capabilities:

- Component hierarchy inspection.
- Component properties and state inspection.
- Context inspection.
- Reactive dependency inspection.
- Event inspection.
- Lua/NUI message inspection.
- State snapshots and history.
- Error and warning inspection.

### SvelteFX Profiler

Planned capabilities:

- Component update timelines.
- Reactive update tracking.
- DOM operation instrumentation where feasible.
- Update duration measurements.
- Expensive list and component detection.
- Memory diagnostics where supported.
- Comparison between development and production behavior.

Instrumentation must be optional and must not impose unnecessary production overhead.

### Testing

Planned tooling:

- Unit testing utilities.
- Component testing helpers.
- Runtime regression tests.
- Compiler output tests.
- NUI integration tests.
- Lua bridge contract tests.
- End-to-end test examples.
- Performance regression tests.

---

## CitizenFX and FiveM integration

FiveM is the primary target environment.

SvelteFX will provide a dedicated integration layer for applications running inside FiveM NUI.

### SvelteFX Bridge

A typed communication layer between Lua and the NUI frontend.

Planned capabilities:

- Typed NUI callbacks.
- Typed client/server event contracts.
- Request/response helpers.
- Payload validation.
- Timeout handling.
- Cancellation where applicable.
- Subscription management.
- Development message inspection.
- Consistent error handling.

Example of a frontend event contract:

```ts
interface ServerEvents {
  'inventory:update': {
    items: InventoryItem[];
  };

  'player:update': {
    money: number;
    job: string;
  };
}
```

Illustrative API (not implemented):

```ts
const inventory = createFXEvent<ServerEvents['inventory:update']>('inventory:update');
```

TypeScript types do not validate messages at runtime. Data received from Lua, the game, or external resources must be validated at runtime when required.

### State synchronization

Planned capabilities:

- Typed state messages.
- Selective subscriptions.
- Reactive UI updates.
- Stale-message protection.
- Duplicate update handling.
- Explicit synchronization boundaries.
- Cleanup when a UI or resource is stopped.

SvelteFX will not assume that every message requires a complete UI update. The bridge should make it possible to update only the state that depends on the received data.

### Resource lifecycle

Planned capabilities:

- NUI initialization helpers.
- Event registration and disposal.
- Callback registration and disposal.
- Resource shutdown cleanup.
- UI visibility and focus helpers where appropriate.
- Development lifecycle diagnostics.

### FiveM development tooling

Planned capabilities:

- Vite integration.
- Development workflow for NUI.
- Build output suitable for FiveM resources.
- Resource manifest examples.
- Lua and TypeScript contract examples.
- Example resources.
- NUI debugging guidance.

SvelteFX does not replace the CitizenFX runtime, game engine, networking, entity synchronization, or the underlying Chromium/CEF environment.

---

## Performance strategy

SvelteFX is performance-oriented, but it does not claim to be faster than official Svelte or React without evidence.

The framework will optimize the work performed by the application, not claim to replace or make the underlying browser DOM inherently faster.

### Compiler and bundle

- Generated JavaScript size.
- Tree-shaking behavior.
- Dead-code elimination.
- Code splitting.
- Lazy loading.
- Development-only code elimination.
- Dependency footprint.

### Runtime and rendering

- Reactive update cost.
- DOM mutation count.
- Component initialization and teardown.
- Large-list rendering.
- Event handling.
- Scheduling behavior.
- Memory allocation and retention.

### FiveM NUI

- Initial UI load time.
- Time to interactive.
- UI open/close cost.
- Lua-to-NUI message handling.
- High-frequency state updates.
- Long-running resource stability.
- Memory usage during extended sessions.

Performance changes must be measured against the unmodified upstream Svelte 5 baseline using equivalent workloads and production builds.

---

## Compatibility strategy

Because SvelteFX is a direct fork, upstream compatibility requires active maintenance.

The project will:

- Keep a clearly identified upstream Svelte remote.
- Record the upstream commit used as the base for each SvelteFX release.
- Regularly review upstream releases and security fixes.
- Rebase or merge upstream changes in controlled batches.
- Maintain regression tests for compiler and runtime behavior.
- Document intentional differences from upstream.
- Avoid silently changing standard Svelte semantics.
- Publish a compatibility policy before declaring a stable release.

The initial goal is to preserve as much Svelte 5 source-level compatibility as practical. Compatibility must be verified by tests; it should not be assumed.

---

## Repository structure

What exists today:

```text
packages/svelte/          forked Svelte compiler and runtime (upstream-derived)
packages/fivem-bridge/    @sveltefx/fivem-bridge, with lua/sveltefx.lua
packages/vite-plugin/     @sveltefx/vite
packages/kit/             @sveltefx/kit
packages/create/          @sveltefx/create (create-sveltefx)
examples/                 complete FiveM resources: minimal, hud, kit, phone
benchmarks/nui/           SvelteFX vs Svelte vs React on NUI workloads
docs/                     upstream tracking, compatibility, versioning, architecture, FiveM
scripts/upstream-sync.mjs upstream status and merge
UPSTREAM                  upstream commit the fork is based on
```

The target structure, which will be filled in as the roadmap progresses:

```text
sveltefx/
├── packages/
│   ├── svelte/                 # Forked Svelte compiler and runtime
│   ├── state/                  # State management
│   ├── async/                  # Async resources and UI patterns
│   ├── errors/                 # Error handling utilities
│   ├── router/                 # Optional router
│   ├── forms/                  # Forms and validation
│   ├── devtools/               # Developer tools
│   ├── profiler/               # Performance instrumentation
│   ├── testing/                # Testing utilities
│   ├── fivem-bridge/           # Lua/NUI communication
│   └── ui/                     # Optional UI primitives
│
├── integrations/
│   ├── vite/
│   ├── typescript/
│   └── lua/
│
├── examples/
│   ├── minimal/
│   ├── inventory/
│   ├── smartphone/
│   ├── hud/
│   └── banking/
│
├── benchmarks/
│   ├── compiler/
│   ├── runtime/
│   ├── reactivity/
│   ├── lists/
│   └── nui/
│
├── docs/
│   ├── architecture/
│   ├── compiler/
│   ├── runtime/
│   ├── fivem/
│   └── guides/
│
└── scripts/
    ├── upstream/
    └── release/
```

The `packages/svelte` directory represents the direct Svelte fork. The other packages are additions maintained by SvelteFX.

---

# Development roadmap

The roadmap is ordered to reduce risk. SvelteFX must first become a reliable fork of Svelte 5 before adding large amounts of new framework functionality.

Checkboxes represent planned work. They should only be checked when the work is implemented, reviewed, and tested.

## Phase 0 — Project definition and upstream baseline

**Objective:** establish the fork, understand the codebase, and create a reproducible baseline.

- [x] Choose and document the exact Svelte 5 upstream base.
- [x] Fork the official Svelte repository.
- [x] Preserve upstream history and notices.
- [x] Add an `upstream` Git remote.
- [x] Create the SvelteFX development branch.
- [x] Document the upstream synchronization process.
- [x] Identify compiler, runtime, reactivity, and tooling packages.
- [x] Map the Svelte 5 compilation and rendering pipeline.
- [x] Run the upstream test suite successfully.
- [x] Run the upstream build successfully.
- [x] Record baseline package sizes.
- [x] Create initial compiler and runtime benchmarks.
- [x] Document the supported development environment.
- [x] Define versioning and release conventions.

**Exit criteria:** a clean Svelte 5 fork that builds, passes its baseline tests, and can be synchronized with upstream in a documented way.

## Phase 1 — SvelteFX identity and repository foundations

**Objective:** turn the fork into a maintainable independent project without changing core behavior unnecessarily.

- [x] Rename project metadata and package scopes where appropriate.
- [x] Define the SvelteFX package naming strategy.
- [x] Add project documentation and contribution guidelines.
- [x] Establish code formatting and linting rules.
- [x] Configure continuous integration.
- [x] Add automated tests to pull requests.
- [x] Add a changelog.
- [x] Define a compatibility policy.
- [x] Define how upstream changes are recorded.
- [x] Separate upstream-derived code from SvelteFX-specific changes in commit history.
- [x] Create issue and pull request templates.

**Exit criteria:** contributors can build, test, understand, and review the fork consistently.

## Phase 2 — Core architecture and internal documentation

**Objective:** understand the existing engine before changing its behavior.

- [x] Document compiler stages and key transformations.
- [x] Document generated component structure.
- [x] Document runtime module responsibilities.
- [x] Document reactivity and scheduling behavior.
- [x] Document component creation and destruction.
- [x] Document DOM update paths.
- [x] Identify current development-only instrumentation.
- [x] Identify extension points for SvelteFX features.
- [x] Create architecture decision records for core modifications.
- [x] Define rules for changes that affect standard Svelte semantics.

**Exit criteria:** core contributors understand where a proposed feature belongs and what it could affect.

## Phase 3 — Compiler evolution

**Objective:** establish the SvelteFX compiler while preserving existing Svelte behavior.

- [x] Create compiler regression tests for the fork.
- [x] Verify standard Svelte 5 syntax and Runes behavior.
- [x] Add SvelteFX-specific diagnostics where useful.
- [ ] Improve error messages and source locations where feasible.
- [x] Add optional development metadata for DevTools.
- [x] Investigate generated-code size.
- [x] Benchmark compiler output against upstream.
- [x] Investigate safe compile-time optimizations.
- [ ] Add tests for every compiler optimization.
- [x] Ensure development instrumentation can be removed from production builds.
- [x] Document compiler differences from upstream.

**Exit criteria:** the SvelteFX compiler builds real applications and passes its compatibility and regression suite.

## Phase 4 — Runtime and reactivity evolution

**Objective:** improve runtime observability, lifecycle reliability, and update behavior without regressing correctness.

- [x] Map reactive dependency tracking.
- [x] Map invalidation and scheduling behavior.
- [x] Map component lifecycle and teardown paths.
- [x] Add runtime regression tests.
- [x] Add development-only reactive diagnostics.
- [x] Add lifecycle leak detection utilities where feasible.
- [x] Investigate update scheduling improvements.
- [x] Investigate avoidable allocations.
- [x] Investigate DOM update hot paths.
- [x] Add benchmarks for each proposed runtime change.
- [x] Verify cleanup of listeners and subscriptions.
- [x] Document runtime-specific SvelteFX changes.

**Exit criteria:** runtime modifications are covered by tests and show measurable improvements or provide a clearly justified capability.

## Phase 5 — State management

**Objective:** provide a consistent state architecture built around SvelteFX reactivity.

- [x] Define store and state APIs.
- [x] Implement typed global stores.
- [x] Implement derived selectors.
- [x] Implement selective subscriptions.
- [x] Define state ownership and disposal rules.
- [x] Add middleware or instrumentation hooks.
- [x] Add persistence adapters.
- [x] Add state snapshots.
- [x] Add state history.
- [x] Investigate time-travel debugging.
- [x] Add unit and integration tests.
- [x] Document state patterns and performance considerations.

**Exit criteria:** applications can manage local and shared state with predictable subscriptions and lifecycle behavior.

## Phase 6 — Async UI and error handling

**Objective:** make asynchronous interfaces and failures predictable.

- [x] Define async resource primitives.
- [x] Add loading, success, and error states.
- [x] Add cancellation support.
- [x] Protect against stale responses and race conditions.
- [x] Add optional resource caching.
- [x] Add data preloading utilities.
- [x] Define error propagation rules.
- [x] Implement fallback and recovery patterns.
- [x] Investigate component-level error boundaries or equivalent mechanisms.
- [x] Add async and error regression tests.
- [x] Document recommended patterns.

**Exit criteria:** asynchronous work and recoverable UI errors can be handled consistently without introducing hidden runtime behavior.

## Phase 7 — Developer tools and profiling

**Objective:** make SvelteFX inspectable and debuggable.

- [x] Define the DevTools protocol.
- [x] Expose development-only component metadata.
- [x] Build component hierarchy inspection.
- [x] Build state inspection.
- [x] Build reactive dependency inspection.
- [x] Build event inspection.
- [x] Add state snapshots and history visualization.
- [x] Build component update profiling.
- [x] Add performance timelines.
- [x] Add diagnostics for common lifecycle problems.
- [x] Ensure production builds exclude unnecessary instrumentation.
- [x] Document browser and FiveM debugging workflows.

**Exit criteria:** developers can inspect component state, reactive updates, events, and performance during development.

## Phase 8 — CitizenFX / FiveM integration

**Objective:** make SvelteFX practical and safe for real FiveM NUI resources.

- [x] Define supported FiveM runtime targets.
- [x] Document NUI communication constraints.
- [x] Design the Lua/TypeScript contract format.
- [x] Implement typed NUI callback helpers.
- [x] Implement typed event helpers.
- [x] Add runtime payload validation.
- [x] Add request/response helpers.
- [x] Add timeout and error handling.
- [x] Add subscription disposal.
- [x] Add resource lifecycle helpers.
- [x] Add state synchronization utilities.
- [x] Add development message inspection.
- [x] Add Vite integration and build examples.
- [x] Add resource manifest examples.
- [ ] Test in an actual FiveM environment.
- [x] Document Enhanced and Legacy runtime considerations separately.

**Exit criteria:** a sample FiveM resource can use SvelteFX for its NUI, communicate with Lua, and clean up its subscriptions and callbacks correctly.

## Phase 9 — Framework ecosystem

**Objective:** provide the common application capabilities expected from a mature framework.

- [x] Implement optional routing.
- [x] Implement typed route definitions.
- [x] Implement form state management.
- [x] Implement validation adapters.
- [x] Add accessibility-focused UI primitives.
- [x] Add dialog and modal primitives.
- [x] Add notification and menu primitives.
- [x] Add virtualized list utilities.
- [x] Add animation and transition utilities.
- [x] Add testing helpers.
- [x] Add starter templates.
- [x] Ensure optional packages are tree-shakeable.
- [x] Document package boundaries and dependency rules.

**Exit criteria:** developers can build a complete multi-screen NUI application using documented SvelteFX packages.

## Phase 10 — Real-world validation and optimization

**Objective:** validate the framework with realistic FiveM workloads.

- [x] Build a representative HUD example.
- [x] Build an inventory example.
- [x] Build a smartphone example.
- [x] Build a banking or dashboard example.
- [x] Test high-frequency state updates.
- [x] Test large lists and tables.
- [x] Test repeated UI open/close cycles.
- [x] Test resource restarts and cleanup.
- [x] Test long-running sessions.
- [x] Measure bundle size and initial load time.
- [x] Measure reactive update performance.
- [x] Measure Lua/NUI communication overhead.
- [x] Compare results with official Svelte 5.
- [x] Compare equivalent workloads with optimized React.
- [x] Publish benchmark methodology and raw results.
- [ ] Fix regressions discovered in real resources.

**Exit criteria:** performance, stability, and compatibility claims are supported by reproducible tests in realistic workloads.

## Phase 11 — Release preparation

**Objective:** prepare a stable public framework.

- [x] Finalize public APIs.
- [x] Finalize compatibility policy.
- [x] Complete migration documentation.
- [x] Complete API documentation.
- [x] Publish installation and setup guides.
- [ ] Publish example resources.
- [x] Audit dependencies.
- [x] Review license and attribution requirements.
- [x] Establish semantic versioning.
- [x] Establish release and security processes.
- [ ] Publish a release candidate.
- [ ] Collect feedback and fix critical issues.
- [ ] Publish the first stable release.

**Exit criteria:** developers can install SvelteFX, build a FiveM NUI resource, understand its APIs, and upgrade according to documented compatibility rules.

## Phase 12 — Long-term evolution

**Objective:** maintain the fork and evolve the platform sustainably.

- [x] Regularly integrate relevant upstream Svelte changes.
- [x] Track upstream security fixes.
- [ ] Maintain compiler and runtime compatibility tests.
- [ ] Expand DevTools and profiling.
- [ ] Improve FiveM development workflows.
- [ ] Add new platform integrations only when justified.
- [ ] Maintain performance regression benchmarks.
- [ ] Publish upgrade guides.
- [ ] Maintain a public technical roadmap.
- [ ] Review architectural decisions as the ecosystem evolves.

**Exit criteria:** SvelteFX remains maintainable, documented, tested, and aligned with its technical goals over time.

---

## Benchmarking

SvelteFX will compare itself against upstream Svelte 5 and other frameworks using equivalent applications and production configurations.

Planned benchmark categories:

| Category     | Measurements                                      |
| ------------ | ------------------------------------------------- |
| Compiler     | Compile time, generated code size                 |
| Bundle       | Compressed output size, dependency footprint      |
| Startup      | Initial load, time to interactive                 |
| Reactivity   | Update latency, update throughput                 |
| DOM          | Mutation count, list rendering time               |
| Lifecycle    | Mount and teardown cost                           |
| Memory       | Heap usage and long-session behavior              |
| FiveM bridge | Message throughput and handling latency           |
| Stability    | Resource restarts, cleanup, long-running sessions |

Benchmarks must document hardware, runtime version, browser/CEF environment, build settings, sample size, and test procedure.

No framework should be declared universally faster based on a single benchmark.

---

## Contributing

Contributions are welcome once the repository's contribution process is established.

Before opening a pull request:

1. Read the contribution guidelines.
2. Explain the problem being solved.
3. Add or update tests.
4. Include benchmark results for performance-sensitive changes.
5. Document public API changes.
6. Identify whether the change modifies upstream-derived core behavior or adds SvelteFX-specific functionality.

Changes to the compiler and runtime require particular care because they can affect all applications using the framework.

---

## Project status

**Current status: foundations and FiveM integration delivered; core and ecosystem work in progress.**

- Done: phase 0 (upstream baseline), phase 1 (repository foundations), most of phase 8 (FiveM bridge, Lua 5.5 helper, Vite plugin, example resources), most of phases 5 and 6 (state and async data in `@sveltefx/kit`), forms and UI primitives of phase 9, an in-page DevTools panel (part of phase 7), the first benchmarks of phase 10.
- Not done yet: testing in a running FiveM client, changes to the forked compiler and runtime (phases 3–4), the router, component-level DevTools (hierarchy, dependencies, profiling) and the release work (phase 11).
- The compiler and runtime are still identical to upstream Svelte at the commit in [`UPSTREAM`](UPSTREAM).

Roadmap checkboxes are checked only for work that is implemented, tested and documented.

---

## License and attribution

SvelteFX is derived from the Svelte project.

SvelteFX is derived from [Svelte](https://github.com/sveltejs/svelte) (MIT, © Svelte contributors); the upstream license is kept in [`LICENSE.md`](LICENSE.md) and upstream history is preserved. SvelteFX additions are also published under the MIT license: `LICENSE.md` names both the Svelte contributors and the SvelteFX contributors, and each published package contains its own `LICENSE.md`. Security issues: [SECURITY.md](SECURITY.md).

Before publishing modified source code or distributing releases:

- Preserve applicable upstream copyright and license notices.
- Review the upstream license and all relevant third-party notices.
- Clearly identify SvelteFX modifications.
- Do not imply endorsement or official affiliation with Svelte, Cfx.re, or FiveM.

---

## Final vision

SvelteFX aims to bring together an evolved Svelte 5 foundation, a complete framework ecosystem, and dedicated CitizenFX tooling.

It will develop the compiler and runtime directly, add the capabilities needed for complex applications, and make FiveM NUI a first-class development target.

**Built on Svelte. Evolved for CitizenFX.**
