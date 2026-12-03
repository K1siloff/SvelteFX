# Moving an existing NUI to SvelteFX

A resource does not have to be rewritten at once. The page can move first while the Lua side keeps sending what it sends today, then the Lua side adopts `sveltefx.lua` when convenient.

## 1. Keep the Lua side as it is

`@sveltefx/fivem-bridge` understands what most resources already exchange:

| Today in Lua                                                           | On the page with the bridge                                                                   |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `SendNUIMessage({ action = "open", data = {...} })`                    | `bridge.on('open', (data) => …)` or `bridge.store('open', initial)`                           |
| `SendNUIMessage({ type = "open", … })`                                 | `createBridge({ messageKey: 'type' })`; without a `data` key the whole message is the payload |
| `RegisterNUICallback("buy", function(data, cb) cb({ ok = true }) end)` | `await bridge.call('buy', data)` returns `{ ok: true }`                                       |

Plain messages and plain callback answers are passed through unchanged. Messages sent before the page loaded are still lost, as they are today, until the Lua side uses `SvelteFX.send` (step 4).

## 2. The build

```js
// vite.config.js
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { sveltefx } from '@sveltefx/vite';

export default {
	plugins: [svelte(), sveltefx({ outDir: '../dist' })]
};
```

`sveltefx()` sets `base: './'` (remove your own), turns off the module preload polyfill, lowers CSS for the NUI Chromium and warns about features it lacks ([@sveltefx/vite](../packages/vite-plugin/README.md)). `fxmanifest.lua` keeps `ui_page "dist/index.html"` and `files { "dist/**/*" }`.

## 3a. From a Svelte 5 page

Components do not change: the SvelteFX compiler produces exactly what upstream Svelte produces at the same commit (checked on every push). Point the `svelte` dependency at SvelteFX ([versioning.md](versioning.md): the workspace or a git dependency today, `"svelte": "npm:@sveltefx/svelte@…"` once published), then replace the hand-written plumbing:

| Hand-written                                                                | SvelteFX                                                         |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `window.addEventListener('message', …)` with a `switch` on `action`         | `bridge.on(name, handler)` per message, typed by the contract    |
| ``fetch(`https://${GetParentResourceName()}/name`, { method: 'POST', … })`` | `bridge.call(name, data, { timeout })`                           |
| a `writable` updated from messages                                          | `bridge.store(name, initial)` (one update per frame)             |
| `$state` reassigned with every resent list                                  | `bridge.sync(name, target, { key })` (writes only what changed)  |
| `typeof GetParentResourceName === 'undefined'` checks                       | `isNui()`                                                        |
| fake messages for the browser                                               | `bridge.mock.emit(name, data)`, `bridge.mock.callback(name, fn)` |

## 3b. From a React page

The common React NUI setup (a `useNuiEvent` hook, a `fetchNui` helper, `debugData` for the browser, a visibility provider) maps one to one:

| React NUI                               | SvelteFX                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------- |
| `useNuiEvent('setData', setData)`       | `const data = bridge.store('setData', initial)`, read as `$data`            |
| `useNuiEvent('ping', handler)`          | `$effect(() => bridge.on('ping', handler))`: `on` returns its cleanup       |
| `fetchNui('buy', payload, mock)`        | `bridge.call('buy', payload)`; the mock is `bridge.mock.callback('buy', …)` |
| `debugData([{ action, data }])`         | `bridge.mock.emit(action, data)`                                            |
| `isEnvBrowser()`                        | `!isNui()`                                                                  |
| visibility provider + `useExitListener` | `const visible = bridge.visibility()` (Escape closes and tells Lua)         |
| `useState` / `useMemo` / `useEffect`    | `$state` / `$derived` / `$effect`                                           |
| `useRef` on an element                  | `bind:this`                                                                 |
| `createContext` / `useContext`          | `setContext` / `getContext`                                                 |
| `React.memo`, `useCallback`             | not needed: only the parts that read a changed value update                 |
| virtualised list library                | `VirtualList` from `@sveltefx/kit`                                          |
| Framer Motion                           | `animate`, `animated`, `draggable`, `layout` from `@sveltefx/kit`           |

JSX becomes Svelte markup: `className` → `class`, `onClick={fn}` → `onclick={fn}`, `{cond && <X />}` → `{#if cond}<X />{/if}`, `items.map(…)` → `{#each items as item (item.id)}`.

## 4. Then the Lua side

Load `sveltefx.lua` (GTA V Enhanced) or `sveltefx.legacy.lua` (GTA V Legacy, [runtimes.md](fivem/runtimes.md)) before your client scripts and replace, one at a time:

| Before                                          | After                                               | What it adds                                          |
| ----------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------- |
| `SendNUIMessage({ action = n, data = d })`      | `SvelteFX.send(n, d)`                               | held until the page is ready; late duplicates dropped |
| several `SendNUIMessage` per frame (HUD)        | `SvelteFX.queue(n, d)`                              | one message per tick, latest value per name           |
| `RegisterNUICallback(n, function(d, cb) … end)` | `SvelteFX.register(n, function(d) return … end)`    | Lua errors reach the page as `NuiCallbackError`       |
| `SetNuiFocus(true, true)` + a close callback    | `SvelteFX.setVisible(true)`, `SvelteFX.onClose(fn)` | focus released on close and when the resource stops   |

On the page, call `bridge.ready()` once the app is mounted so held messages are delivered. Both forms can coexist during the move: the bridge accepts plain and SvelteFX messages at the same time.
