# @sveltefx/fivem-bridge

Typed, validated and observable communication between FiveM Lua scripts and a Svelte NUI page.

Two halves that work together:

- **`@sveltefx/fivem-bridge`** (TypeScript, no dependencies) for the page;
- **`lua/sveltefx.lua`** (Lua 5.5, FiveM for GTA V Enhanced) for the client script, or **`lua/sveltefx.legacy.lua`** (Lua 5.4, GTA V Legacy).

The page half also accepts the plain `{ action, data }` messages most resources already send, so it can be adopted one screen at a time.

## Install

```sh
pnpm add @sveltefx/fivem-bridge
```

Copy `node_modules/@sveltefx/fivem-bridge/lua/sveltefx.lua` into your resource and load it before your own client scripts:

```lua
-- fxmanifest.lua
ui_page "dist/index.html"
files { "dist/**/*" }
client_scripts { "lua/sveltefx.lua", "client.lua" }
```

`examples/minimal` in the repository is a complete resource that does this as part of its build.

## Describe the contract

The contract lists what Lua and the page exchange. It is the single source of truth for names and payload types.

```ts
// src/bridge.ts
import { createBridge, type BridgeContract } from '@sveltefx/fivem-bridge';

export interface Contract extends BridgeContract {
  events: {
    // Lua -> page
    'player:update': { money: number; job: string };
    'inventory:set': Array<{ slot: number; name: string; count: number }>;
  };
  callbacks: {
    // page -> Lua
    'inventory:use': { request: { slot: number }; response: { used: boolean } };
  };
}

export const bridge = createBridge<Contract>({ inspect: import.meta.env.DEV });
```

Names and payloads are now checked by TypeScript in `on`, `store`, `sync` and `call`. TypeScript does not check what Lua actually sends: add [validators](#validation) for payloads you depend on.

## Lua → page

```lua
SvelteFX.send("player:update", { money = 500, job = "police" })   -- now (or as soon as the page is ready)
SvelteFX.queue("hud:speed", speed)                                 -- batched: one message per tick
```

`send` numbers each message per name. `queue` collects everything queued during a tick into one `SendNUIMessage` and keeps only the latest value of each name (pass `false` as third argument to keep every value, e.g. for chat lines).

On the page:

```svelte
<script lang="ts">
  import { bridge } from './bridge';

  // Reactive value; messages received during a frame are combined and applied once.
  const player = bridge.store('player:update', { money: 0, job: 'unemployed' }, { mode: 'merge' });

  // Or a plain handler. Returns its unsubscribe function.
  bridge.on('player:update', (data) => console.log(data.money));
</script>

<p>{$player.job}: ${$player.money}</p>
```

| API                                               | Use                                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `bridge.on(name, handler)`                        | Call `handler(data)` for each message. Returns `off()`.                                                                   |
| `bridge.on(name, handler, { coalesce: 'frame' })` | At most one call per frame, with the last payload: write HUD values straight into `$state`. `signal` removes the handler. |
| `bridge.flush()`                                  | Applies now the updates waiting for the next frame.                                                                       |
| `bridge.onAny(handler)`                           | `handler(name, data)` for every message.                                                                                  |
| `bridge.once(name, { signal? })`                  | Promise of the next payload.                                                                                              |
| `bridge.store(name, initial, options)`            | Svelte store (`$store`, `fromStore`). `mode: 'replace' \| 'merge'`, `coalesce: 'frame' \| 'none'`, `equals`.              |
| `bridge.sync(name, target, options)`              | Keeps a `$state` object or array equal to each payload, writing only what changed. See below.                             |

Messages whose `seq` is not greater than the last one received for that name are dropped: a late or duplicated message never overwrites newer state.

### Resent states: `sync`

Many resources resend a whole state (an inventory, a job list) whenever something changes. Assigning it to `$state` rebuilds every row. `sync` writes only the values that differ, so Svelte updates only the parts of the page that depend on them:

```svelte
<script lang="ts">
  const items = $state<Item[]>([]);
  const inventory = bridge.sync('inventory:set', items, { key: 'slot', owned: true });
  bridge.on('inventory:slot', ({ slot, count }) => inventory.patch([slot, 'count'], count));
</script>

{#each items as item (item.slot)}<Row {item} />{/each}
```

- `key`: identifies array items so moved items keep their object.
- `owned: true`: the bridge compares each payload with the previous one (plain JSON, cheap) and touches the `$state` target only where they differ. In this mode, change the target only through `inventory.patch(path, value)`; `inventory.resync()` forgets the previous payload.
- `coalesce: 'frame'` applies only the last payload of a frame. Patches made with `patch()` stay in order.

`reconcile(target, source, { key })` is the same algorithm as a standalone function.

## Page → Lua

```lua
SvelteFX.register("inventory:use", function(data)
    local used = UseItem(data.slot)          -- an error here rejects the call on the page
    return { used = used }
end)

SvelteFX.registerAsync("bank:balance", function(data, resolve, reject)
    TriggerServerEvent("bank:getBalance")
    -- ... later: resolve(balance) or reject("bank offline")
end)
```

```ts
try {
  const { used } = await bridge.call('inventory:use', { slot: 3 }, { timeout: 5000 });
} catch (error) {
  // NuiTimeoutError, NuiAbortError, NuiCallbackError (Lua error, HTTP error), NuiValidationError
}
```

Calls time out after 10 s by default (`timeout` option on the bridge or the call, `0` to disable), accept an `AbortSignal`, and are all aborted by `bridge.dispose()`. `call()` also works with callbacks registered with plain `RegisterNUICallback`: their raw response is returned.

## Visibility and focus

```lua
RegisterCommand("phone", function()
    SvelteFX.setVisible(true, { focus = true, cursor = true, keepInput = false })
end, false)

SvelteFX.onClose(function()   -- the page closed itself (Escape or visible.close())
    print("phone closed")
end)
```

```svelte
<script lang="ts">
  const visible = bridge.visibility(); // closeKeys: ['Escape'] by default
</script>

{#if $visible}
  <Phone onclose={() => visible.close()} />
{/if}
```

`visible.close()` and the close keys hide the page and tell Lua, which releases the NUI focus. A key already handled by the page (`event.preventDefault()`, as the kit's `Dialog` does for Escape) does not close it. If the resource stops while the UI has focus, `sveltefx.lua` releases it so the player is never left stuck; if only the page reloads (`nui_devtools`, a CEF crash), the new page is told on `ready()` whether Lua shows it, so it comes back open instead of leaving the focus on an empty screen.

## Page lifecycle

```ts
mount(App, { target: document.getElementById('app')! });
void bridge.ready(); // Lua now sends what it held while the page was loading
```

`SvelteFX.onReady(fn)` runs in Lua when the page is ready (again after every page reload). `bridge.dispose()` removes every listener, store subscription and pending call.

## Validation

```ts
const bridge = createBridge<Contract>({
  validators: {
    events: {
      'player:update': PlayerSchema, // any Standard Schema: Zod, Valibot, ArkType...
      'hud:health': (v): v is number => typeof v === 'number' // or a type guard
    },
    responses: { 'inventory:use': UseResultSchema }
  },
  onError: (error, context) => reportToServer(error, context)
});
```

An invalid event is dropped and reported to `onError` (default: `console.error`); handlers never see it. An invalid response rejects the call with `NuiValidationError`.

## Developing in a browser

Outside FiveM (`GetParentResourceName` is missing), `call()` is answered by mocks and Lua messages can be simulated:

```ts
if (!bridge.inNui) {
  bridge.mock.callback('inventory:use', ({ slot }) => ({ used: slot === 1 }));
  bridge.mock.emit('player:update', { money: 1200, job: 'mechanic' });
}
```

Emit simulated messages after mounting: like in the game, messages sent before a component listens are not replayed. The reserved `sfx:close` callback is answered automatically.

## Testing

```ts
import { createTestBridge } from '@sveltefx/fivem-bridge/testing';

const lua = createTestBridge<Contract>();
lua.respond('bank:deposit', ({ amount }) => ({ balance: 100 + amount }));
render(Bank, { props: { bridge: lua.bridge } });
lua.emit('bank:open', { owner: 'Franklin' }); // or emitBatch, emitRaw
lua.flush();
expect(lua.callsTo('bank:deposit')).toEqual([{ amount: 50 }]);
expect(lua.errors).toEqual([]);
```

A real bridge wired to an in-memory Lua side: calls go through `fetch` with the response envelope of `sveltefx.lua`, messages through `message` events, so validation, timeouts and the inspector behave as in the game. A call with no `respond` fails with HTTP 404, like a missing `RegisterNUICallback`.

## Inspector

With `inspect: true` (or `{ limit }`), `bridge.inspector` records the last messages, calls, responses, errors, dropped and invalid payloads, with timings. It is a store: render it in a debug panel or log it.

```ts
bridge.inspector?.subscribe((entries) => console.table(entries.slice(-10)));
```

## Cleanup

`bridge.dispose()` removes every listener (page and window), cancels the work waiting for the next frame, clears timers, and rejects with `NuiAbortError` the calls in flight and the `once()` still waiting. `bridge.onDispose(fn)` runs `fn` then, for what you set up around the bridge. Tests check that nothing is left after `dispose()`, also after 50 create/dispose cycles like a page reloaded by `restart`.

## Page errors in the F8 console

In game, errors of a NUI page only show in the CEF DevTools (`nui_devtools`). `forwardErrors` sends them to Lua, which prints them in the F8 console:

```ts
import { forwardErrors } from '@sveltefx/fivem-bridge';

forwardErrors(bridge); // uncaught errors, unhandled rejections, and what the bridge reports
```

```text
[sveltefx] page error (event-handler) in hud:speed: TypeError: speed.toFixed is not a function
at speed (https://cfx-nui-my-hud/assets/index.js:1:2345)
```

At most 20 errors a minute are sent (`limit`); the count of the others comes with the next one. Outside FiveM nothing is sent. `bridge.reportError(error, { name })` reports an error the page caught itself (the kit's `ErrorBoundary` does), and `bridge.onReport(listener)` sees every reported error. In Lua, `SvelteFX.onPageError(fn)` receives `{ kind, name, message, stack?, dropped? }`, for example to send it to a server log.

`forwardErrors` is a separate function: a page that does not call it does not bundle it.

## Lua API

| Function                                                        | Description                                                                                                                    |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `SvelteFX.send(name, data)`                                     | Send now (held until the page is ready).                                                                                       |
| `SvelteFX.queue(name, data, coalesce?)`                         | Send with everything else queued this tick, as one message. Keeps only the latest value per name unless `coalesce` is `false`. |
| `SvelteFX.flush()`                                              | Send the queue now.                                                                                                            |
| `SvelteFX.register(name, fn)`                                   | NUI callback; the return value is the response, an error rejects the call.                                                     |
| `SvelteFX.registerAsync(name, fn)`                              | `fn(data, resolve, reject)`; only the first answer counts.                                                                     |
| `SvelteFX.setVisible(visible, { focus?, cursor?, keepInput? })` | Show/hide the page and set the NUI focus.                                                                                      |
| `SvelteFX.isVisible()`, `SvelteFX.isReady()`                    | State.                                                                                                                         |
| `SvelteFX.onReady(fn)`, `SvelteFX.onClose(fn)`                  | Lifecycle handlers.                                                                                                            |
| `SvelteFX.onPageError(fn)`                                      | Errors forwarded by the page (`forwardErrors`), after they are printed in F8.                                                  |
| `SvelteFX.enableStorage({ prefix?, maxSize? })`                 | Lets the page keep data in the client resource KVP (`kvpStorage` in `@sveltefx/kit`). Off until called.                        |

`lua/sveltefx.lua` is for FiveM on GTA V Enhanced (Lua 5.5). `lua/sveltefx.legacy.lua` is the same file for GTA V Legacy (Lua 5.4, `lua54 'yes'`), generated by the package build: see [Enhanced and Legacy](../../docs/fivem/runtimes.md). Tests: `pnpm test:lua` runs the whole suite on a real Lua 5.5 VM and again on a Lua 5.4 VM, with the FiveM natives mocked.
