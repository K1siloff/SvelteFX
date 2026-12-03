# @sveltefx/kit

What a FiveM NUI page needs beyond components, built on [`@sveltefx/fivem-bridge`](../fivem-bridge):

| Need                                | Kit                                                                                                      | Built into Svelte 5 / React                                                      |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Data from a Lua callback            | `nuiResource`: states, cancellation, stale-answer protection, cache                                      | hand-written `fetch` + flags                                                     |
| Settings that survive cache wipe    | `createState` + `kvpStorage`: resource KVP through `sveltefx.lua`                                        | `localStorage` (cleared with cache)                                              |
| Undo / redo, snapshots              | `createState({ history })`                                                                               | none                                                                             |
| 2000-slot inventory, chat history   | `VirtualList`: fixed or measured sizes, grid, horizontal, chat, sticky headers, scroll anchoring         | none built in (react-window, TanStack Virtual, virtua are separate)              |
| Game-style menu                     | `Menu`: arrows / W-S, Enter, Backspace, skips disabled items                                             | none                                                                             |
| Confirm dialog                      | `Dialog`: focus trap, Escape closes the dialog, not the whole NUI                                        | native `<dialog>`; Escape also closes the NUI                                    |
| Toasts from Lua                     | `createNotifications().listen(bridge, 'notify')` + `Notifications`                                       | none                                                                             |
| Forms                               | `createForm` with any Standard Schema (Zod, Valibot, ArkType...)                                         | none                                                                             |
| Phone apps that keep their state    | `KeepAlive`, `RouterView keep`: hidden pages stay mounted                                                | React `<Activity>`; none in Svelte                                               |
| Content above everything else       | `Portal`: contexts, transitions and reactivity kept                                                      | React `createPortal`; none in Svelte                                             |
| Optimistic updates                  | `resource.optimistic(update, action)` with rollback                                                      | React `useOptimistic`; none in Svelte                                            |
| Pages (phone, tablet, garage)       | `createRouter` + `RouterView`: typed paths, guards, lazy pages, Lua                                      | none (router libraries are separate)                                             |
| Debugging inside the game           | `Devtools`: Lua messages, callbacks with timings, states, undo (F2)                                      | browser DevTools only                                                            |
| Which component updates, how long   | `Devtools` Components and Profiler tabs (development builds)                                             | React DevTools extension; none for Svelte 5                                      |
| Blur and liquid glass over the game | `glass` / `<Glass>`: WebGL, reads the game image                                                         | none: CSS `backdrop-filter` cannot see the game                                  |
| Springs, hover / press, drag, FLIP  | `animate`, `animated`, `draggable`, `layout` with shared `id`: what Framer Motion does, for Svelte       | none (Framer Motion is React only, separate)                                     |
| What a closed menu left running     | `installLeakDetection`: listeners, timers, frames, bridge subscriptions, with the line that created them | React `<StrictMode>` runs effects twice, without naming the leak; none in Svelte |

Third-party libraries cover some of these for the web; none of them knows the Lua side (callbacks, KVP, NUI focus). Everything works in a browser too (bridge mocks), and nothing is in the bundle unless imported.

```sh
pnpm add @sveltefx/kit @sveltefx/fivem-bridge
```

`examples/kit` in the repository is a complete resource (inventory, shop, dialog, notifications, settings) using all of it.

## Async data: `nuiResource` / `createResource`

```svelte
<script lang="ts">
  import { nuiResource } from '@sveltefx/kit';
  import { bridge } from './bridge';

  const player = nuiResource(bridge, 'player:info', { staleTime: 10_000, retry: 1 });
  player.load({ id: 3 });
</script>

{#if $player.status === 'loading'}Loading...
{:else if $player.status === 'error'}{String($player.error)}
{:else if $player.data}{$player.data.name}{/if}
<button disabled={$player.loading} onclick={() => player.refresh()}>Refresh</button>
```

- `load(args)` cancels the previous load: a late answer for old arguments never replaces newer data. It never rejects; the outcome is in the state (`status`, `data`, `error`, `loading`, `updatedAt`).
- Cache per arguments (50 entries, LRU, shareable with `createResourceCache`). With `staleTime`, fresh data is used without a request; stale data is shown at once and refreshed in the background.
- Identical concurrent requests are shared; `preload(args)` warms the cache (hover, next page).
- `cancel()`, `mutate(data)` (optimistic update), `invalidate(args?)`, `retry` / `retryDelay`, `keepPrevious`.
- `createResource((args, signal) => ...)` works with any async function.

### Optimistic updates

```ts
await inventory.optimistic(
  (items) => items.filter((item) => item.slot !== slot), // shown at once
  () => bridge.call('inventory:drop', { slot }),
  { commit: (result, items) => items } // optional: adjust with Lua's answer
);
```

If the callback fails, the previous data comes back (or the resource reloads when something else changed it meanwhile) and the error is rethrown.

## State: `createState`

```ts
import { createState, kvpStorage } from '@sveltefx/kit';

export const settings = createState(
  { volume: 5, hud: true },
  {
    name: 'settings', // shown in the DevTools panel
    history: 20, // undo / redo
    persist: { storage: kvpStorage(bridge), key: 'settings', version: 1 }
  }
);

settings.patch({ volume: 8 });
settings.undo();
const volume = settings.select((s) => s.volume); // notifies only when the volume changes
```

A Svelte store (`$settings`, `fromStore`) usable from any module, with `set` / `update` / `patch`, `select(selector, equals?)`, `snapshot()` / `restore()`, `undo()` / `redo()` / `history`, `reset()`, `middleware` (transform or refuse a change), `ready` (persisted value loaded) and `dispose()`. Values are immutable: change them through the state.

Storage adapters: `kvpStorage(bridge)` (needs `SvelteFX.enableStorage()` in the client script; falls back to `localStorage` in a browser), `localStorageAdapter()`, `memoryStorage()`, or any `{ get, set, remove }`. Saved data carries a `version`; `migrate(data, version)` converts older data, and restored objects are merged into the initial value so new fields keep their default.

```lua
-- client.lua
SvelteFX.enableStorage()                 -- keys stored as "sfx:<key>", values up to 64 KiB
SvelteFX.enableStorage({ prefix = "phone:", maxSize = 16384 })
```

## Components

Import each from its own path; they are styled with CSS variables (`--sfx-surface`, `--sfx-text`, `--sfx-accent`, `--sfx-radius`...).

### VirtualList

```svelte
<VirtualList items={slots} itemHeight={64} height={360} columns={5} gap={6} key={(s) => s.slot}>
  {#snippet children(slot)}<Slot {slot} />{/snippet}
</VirtualList>
```

Renders the items in view plus `overscan` rows; the rest of the list is one empty box of the right size. Without `key`, rows are reused while scrolling.

Items that size themselves (messages, cards with text) take `estimateSize` instead of `itemHeight`: each rendered item is measured (one `ResizeObserver` for the list) and its real size kept, by `key`, when `items` changes.

```svelte
<VirtualList
  items={messages}
  reverse
  estimateSize={44}
  gap={6}
  key={(m) => m.id}
  onStartReached={loadOlder}
>
  {#snippet children(message)}<Bubble {message} />{/snippet}
</VirtualList>
```

- **Offsets in O(log n).** Sizes live in a Fenwick tree: finding the item at a scroll position, or moving everything after an item that grew, costs about 17 steps for 100,000 items. Grid rows take the size of their tallest item.
- **Nothing jumps.** An item above the view that grows or shrinks moves the view with it, in the same frame, before paint (checked in Chromium: 200 frames scrolling up through never-measured items of 20 to 110 px, no visible item moved). Items added above the view (older messages loaded) leave the one being read where it was, with `key`.
- **Chat.** `reverse` starts at the last item, aligns a short conversation to the bottom and stays at the end while messages arrive or grow, until the player scrolls up; `scrollToEnd()` sticks it again.
- **Scrolling to an item.** `scrollToIndex(i, { align: 'start' | 'center' | 'end' | 'nearest', smooth })`: sizes found on the way move the target, so it is corrected on the following frames until the item stands where asked (exact to the pixel for item 70,000 of 100,000, none measured beforehand). Also `scrollToOffset(px)`, `scrollToEnd()`, `getRange()`.
- **Sticky headers.** `sticky={[0, 50, 120]}`: the header of the section in view stays at the top, pushed away by the next one.
- **Overlay.** `overlay` is rendered once over the rows and scrolls with them, for what is placed by index rather than drawn in a row: a selection highlight that slides from row to row (`style:translate="0 {selected * 40}px"` with a transition), a drop marker.
- **Also** `horizontal` (with `itemSize` or `estimateSize`, `width`), `keepMounted` (indices kept in the page out of view, a focused input), `onRangeChange`, `onEndReached` / `onStartReached` (once per item count, within `threshold` px, for infinite lists), padding on the list respected.

`createVirtualizer()` is the layout without the component (custom renderers, canvas); `virtualRange()` the fixed-size computation.

### Menu

```svelte
<Menu
  items={shop}
  title="Shop"
  bind:selected
  onselect={(item) => buy(item)}
  onback={close}
  active={!dialogOpen}
/>
```

Keys are read on the window while `active`, so it works as soon as the NUI has focus. Keys typed in text fields and keys already handled (`preventDefault`) are ignored. `item` snippet for custom rows.

### Dialog

```svelte
<Dialog bind:open title="Sell vehicle?" onclose={...}>
  <p>...</p>
  {#snippet actions()}<button onclick={sell}>Sell</button>{/snippet}
</Dialog>
```

Focus moved inside and trapped (even if it was lost, e.g. a button disabled while submitting), returned on close. Escape closes the top dialog only and is marked handled, so `bridge.visibility()` does not close the whole NUI.

### Notifications

```ts
const notifications = createNotifications({ max: 5, duration: 4000 });
notifications.listen(bridge, 'notify'); // Lua: SvelteFX.send("notify", { message = "Saved", type = "success" })
notifications.push({ message: 'Low fuel', type: 'warning', id: 'fuel' }); // same id replaces
```

`<Notifications {notifications} position="top-right" />` announces them to screen readers (`status` / `alert`), pauses the timer under the pointer, uses inline Lucide icons.

### ErrorBoundary

`<svelte:boundary>` with a fallback and a report: when its children throw while rendering or updating, it shows "Something went wrong" (or `name` + "stopped working") with a Retry button instead of an empty page, and reports the error with `bridge.reportError`, so `forwardErrors(bridge)` prints it in the F8 console.

```svelte
<ErrorBoundary {bridge} name="Bank" details={import.meta.env.DEV}>
  <Bank />
</ErrorBoundary>
```

`fallback` (a snippet receiving `error` and `reset`) replaces the default screen; `onerror` is called too.

### KeepAlive

```svelte
<KeepAlive key={app} max={5}>
  {#snippet children(app)}
    {#if app === 'messages'}<Messages />{:else if app === 'bank'}<Bank />{/if}
  {/snippet}
</KeepAlive>
```

The last `max` apps stay mounted, hidden: scroll position, typed text and loaded data are still there when the player comes back. With the router, `<RouterView {router} keep={['/messages', '/bank']} />` (or `keep` for every page) does the same for pages. Unlike React's `<Activity>`, hidden content keeps running its effects.

### Portal

```svelte
<Portal target="body">
  <Dialog open label="Confirm">...</Dialog>
</Portal>
```

Renders its content in another element (selector or element), for example out of a container with `overflow: hidden` or a transform. Contexts, reactivity and transitions work as if it were in place.

### Devtools

```svelte
{#if import.meta.env.DEV}
  {#await import('@sveltefx/kit/Devtools.svelte') then { default: Devtools }}
    <Devtools {bridge} />
  {/await}
{/if}
```

F2 (`toggleKey`) opens it: Lua messages (including dropped and invalid ones), NUI callbacks with their round-trip time, errors, messages per second, and every named state with undo / redo. The bridge needs `inspect: true`. With the dynamic import above it is not in production builds.

The **Components** and **Profiler** tabs need the SvelteFX runtime's development hook, connected before `mount()`:

```ts
import { installComponentDevtools } from '@sveltefx/kit';

if (import.meta.env.DEV) installComponentDevtools();
mount(App, { target: document.body });
```

Components shows the live component tree with source files. Profiler records, per component, how many effect and template updates ran and how long they took, and which reactive values made it update (the `$state`, `$derived` or store name, with its last value), plus every flush (count, total, slowest) and a timeline of the last 120 flushes against the 16.7 ms of a 60 FPS frame.

The States tab lists the last 50 changes of each named state with the action that made them (`set`, `patch`, your own action names, `undo`, `load`...): **Restore** puts the state back to any of them (time travel), recorded as a new change so it can be undone. Production builds of the runtime never call the hook. The same data is available as stores (`componentTree`, `componentProfile`, `setProfiling`, `resetProfile`) to build your own overlay.

The **Leaks** tab lists what destroyed components left behind. A menu opened and closed for hours that adds a `keydown` listener on every opening, and never removes it, runs that listener hundreds of times per key press by the end of the session:

```ts
import { installComponentDevtools, installLeakDetection } from '@sveltefx/kit';

if (import.meta.env.DEV) {
  installComponentDevtools();
  installLeakDetection({ bridges: [bridge] });
}
mount(App, { target: document.body });
```

| Left behind                                               | Reported when                                      |
| --------------------------------------------------------- | -------------------------------------------------- |
| Listener on `window`, `document`, `<html>` or `<body>`    | still registered after the component was destroyed |
| `setInterval`                                             | still running after the destroy                    |
| `setTimeout`, `requestAnimationFrame` (and loops of them) | its callback runs after the destroy                |
| `bridge.on` / `bridge.onAny` of the bridges given         | still subscribed after the destroy                 |

Each leak shows the component, what was left, the line of the component that created it (through the module's source map, as Vite serves it) and how many times it happened; the first occurrence is also a `console.warn`. Only what the component's own code creates is followed: code in a `.svelte` file or a `.svelte.js` / `.svelte.ts` module, during its setup or one of its effects, and what those callbacks schedule in turn. Timers of libraries it calls (the kit's notifications...) are theirs to manage. Code that runs after an `await` in `onMount` is no longer attributed to the component. `leakReports`, `clearLeaks()` and the `check()` / `stop()` of the returned object give the same results to tests or your own overlay. It patches `addEventListener`, the timer functions and the given bridges, in development only: keep it behind `import.meta.env.DEV`.

## Motion: `slideFx`, `popFx`, `fadeFx`, `flipFx`

Transitions that change only `opacity` and `transform`, which Chromium (and FiveM's CEF) animates on the compositor, without layout. They follow one player setting, `motionPreference`:

| Value              | Effect                                                           |
| ------------------ | ---------------------------------------------------------------- |
| `system` (default) | `reduced` when the system asks for it (`prefers-reduced-motion`) |
| `full`             | slides, scales and moves                                         |
| `reduced`          | fades only, no movement                                          |
| `none`             | no animation: the page changes at once                           |

```svelte
<script lang="ts">
  import { slideFx, popFx, flipFx, motionPreference } from '@sveltefx/kit';

  // e.g. from the player's settings, saved in the KVP with createState
  motionPreference.set('reduced');
</script>

{#each items as item (item.id)}
  <div in:slideFx={{ from: 'right' }} out:slideFx={{ from: 'right' }} animate:flipFx>…</div>
{/each}
<div in:popFx out:popFx={{ duration: 120 }}>…</div>
```

With `out:`, a leaving element gets `inert` and `pointer-events: none` at once: a dialog that fades out does not take the next click or the focus. `Dialog` and `Notifications` use these transitions. `$motion` is the current mode as a store (`full`, `reduced` or `none`), and `motionDuration(ms)` gives `0` when animations are off, for `Tween` or your own code.

## Animation: `animate`, `animated`, `draggable`, `layout`

What Framer Motion gives React, as Svelte actions, in 3 to 6 KB gzip each (`motion` + `AnimatePresence` cover the rest: Svelte's `in:` / `out:` transitions already wait for an element to leave). All of it follows `motionPreference`: with reduced motion, movements jump and only opacity and colors animate; with animations off, everything jumps.

```svelte
<script lang="ts">
  import { animated, draggable, layout, springEasing } from '@sveltefx/kit';
  import { fly } from 'svelte/transition';
</script>

<button use:animated={{ hover: { scale: 1.05 }, press: { scale: 0.95 } }}>Buy</button>

<div use:animated={{ initial: { opacity: 0, y: 20 }, inView: { opacity: 1, y: 0 } }}>...</div>

<div use:draggable={{ axis: 'x', bounds: 'parent', snap: { x: [0, 120, 240] } }}>slider</div>

{#each slots as slot (slot.id)}
  <div use:layout>{slot.name}</div>
{/each}

{#if active === tab}<span class="underline" use:layout={{ id: 'underline' }}></span>{/if}

<div in:fly={{ y: 40, ...springEasing({ duration: 400, bounce: 0.4 }) }}>...</div>
```

- **Springs that are exact and interruptible.** `animate(element, { x, y, scale, rotate, opacity, width, backgroundColor... }, transition)` solves the spring equation (stiffness / damping / mass, or `duration` + `bounce` as in Motion) instead of stepping it, so it is the same at 30 or 144 fps. A value still moving continues from where it is at the speed it has: retargeting mid-flight never jerks. Tweens take an easing or a cubic Bézier. One `requestAnimationFrame` loop for the whole page writes `transform` and `opacity` only (checked in Chromium: 200 springs at once, 16.6 ms frames, none dropped). FiveM's Chromium 103 has neither CSS `linear()` nor separate `translate` / `scale` properties, so springs cannot be handed to CSS and the transforms are composed here.
- **`animated`**: `animate`, `hover`, `press` (pointer, or Enter / Space), `focus` (keyboard focus) and `inView` layered in that order, as `whileHover` / `whileTap` / `whileFocus` / `whileInView`; a value no layer sets any more goes back to where it started.
- **`draggable`**: mouse, touch and pen through `x` / `y`; `axis` (`'lock'` follows the first direction), `bounds` (`'parent'`, an element or limits) with `elastic` resistance past them, throws that glide (`power`, `timeConstant`) and spring back inside the bounds, `snap` points or a snapping function, `onStart` / `onMove` / `onEnd` with velocities. A drag does not end in a click.
- **`layout`**: the element glides to its new place when the page around it changes (an item removed above it, a grid that reflows), measured after the change and before paint, so it never flashes at the new place first (checked in Chromium). `mode: 'size'` (default) also scales from the old size and corrects the border radius; `'position'` keeps text from stretching. Nested `layout` elements move with their parent instead of twice. With `id`, an element that mounts takes over from the one with the same `id` that left or is leaving: tab underlines, a card that opens into a page.
- **`inView`** (`onEnter` / `onLeave`, `amount`, `margin`, `once`), `stagger(gap, { from })` for delays, `springEasing()` to give Svelte transitions a spring, `springGenerator()` / `inertiaGenerator()` for your own loops.

## Glass: `glass`, `<Glass>`

In FiveM, CSS `backdrop-filter: blur()` does nothing: the NUI page is a transparent layer above the game, which is not part of the page, so there is nothing behind an element to blur. `glass` reads the game image in WebGL (the sequence of `CfxTexture`, used by screenshot-basic) and draws the glass under the element itself.

```svelte
<script lang="ts">
  import { glass } from '@sveltefx/kit';
  import Glass from '@sveltefx/kit/Glass.svelte';
</script>

<div use:glass>frosted (blur only)</div>
<div use:glass={{ mode: 'liquid' }}>liquid glass</div>
<Glass as="section" mode="lens" />
```

| `mode`           | Drawn as                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------ |
| `blur` (default) | frosted glass: blur only                                                                         |
| `liquid`         | iOS-like liquid glass: bulged edge that bends the game, chromatic aberration, highlights, shadow |
| `lens`           | a whole dome that magnifies                                                                      |

Each setting can be overridden per element: `blur` (px), `refraction` (px, 0: none), `bezel` (px), `light`, `shadow` (0 to 1), `saturation`, `brightness`, `fusion` (liquid merge with neighbours, px), `tint`. One shared WebGL canvas draws every glass element of the page; it starts with the first one and stops with the last. Engine options (`ior`, `dispersion`, `tintColor`, `temporal` smoothing, default settings of each mode...) go to `configureGlass()`; `glassEngine()` gives the running engine (`setLight`, `onFrame`).

- Existing CSS `backdrop-filter` of the page is replaced too in FiveM (`autoBackdrop`), while an engine runs: `startGlass()` keeps one running on a page without `glass` elements.
- Each glass element gets `data-glass-backdrop="bright"` or `"dark"` from the brightness of the game behind it, to keep text readable.
- `<html>` gets `lg-active` while the engine draws, `lg-fivem` in FiveM, `lg-waiting` while no game image has arrived (loading screens: no black glass), and `lg-fallback` without WebGL (keep a CSS background for that case).
- Black frames keep the last good image, the game image is hooked again after 3 s of black, the blur is smoothed over frames, and only the area covered by glass is computed (the blur runs at low resolution). Nothing runs when no glass element is visible.
- Limits: 16 glass elements on screen at once; the glass shows the game, not another opaque NUI panel below; rotated elements are treated as their box.

Outside FiveM there is no game image: `configureGlass({ source: canvas })` shows a canvas or an image instead (previews, tests). From the liquidglass-nui engine, ported to the kit.

## Router: `createRouter` / `RouterView`

```svelte
<script lang="ts">
  import { createRouter, link } from '@sveltefx/kit';
  import RouterView from '@sveltefx/kit/RouterView.svelte';

  const router = createRouter({
    routes: {
      '/': Home,
      '/inventory/:slot': Slot,
      '/bank': { component: Bank, guard: () => (player.loggedIn ? true : '/login') },
      '/garage': { load: () => import('./Garage.svelte') },
      '*': NotFound
    }
  });
  router.listen(bridge, 'router:navigate'); // SvelteFX.send("router:navigate", "/garage")
</script>

<a href={router.path('/inventory/:slot', { slot: 3 })} use:link={router}>Slot 3</a>
<button onclick={() => router.back()}>Back</button>
<RouterView {router}>
  {#snippet loading()}<p>Loading</p>{/snippet}
</RouterView>
```

In memory, not in the URL: the NUI page has one address and the game owns the history. Static routes win over parameters, wildcards come last. `path()` is typed from the patterns (a missing parameter is a type error). Guards can refuse (`false`) or redirect (a path), synchronously or not; a newer navigation cancels an older one still waiting. `back()` / `forward()` keep 50 entries (`history`). Pages receive `params` and `query` as props and stay mounted when only the params change.

## Forms: `createForm`

```svelte
<script lang="ts">
  const form = createForm({
    initial: { amount: 0 },
    validate: AmountSchema,
    onSubmit: (v) => bridge.call('bank:deposit', v)
  });
</script>

<form onsubmit={(e) => form.submit(e)}>
  <input
    type="number"
    value={$form.values.amount}
    oninput={(e) => form.set('amount', e.currentTarget.valueAsNumber)}
    onblur={() => form.touch('amount')}
  />
  {#each $form.shown.amount ?? [] as message}<p>{message}</p>{/each}
  <button disabled={$form.submitting}>Deposit</button>
  {#if $form.submitError}<p>{($form.submitError as Error).message}</p>{/if}
</form>
```

Validation with any Standard Schema or a function returning errors by path; `onSubmit` receives the schema's output. `shown` holds the errors of touched fields (all of them after a submit attempt). Paths: `'address.city'` or `['items', 0, 'count']`.
