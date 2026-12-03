// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createBridge,
	getResourceName,
	isNui,
	NuiAbortError,
	NuiCallbackError,
	NuiTimeoutError,
	NuiValidationError,
	type BridgeContract,
	type StandardSchemaV1
} from '../src/index.js';

interface Contract extends BridgeContract {
	events: {
		'player:update': { money: number; job: string };
		'hud:health': number;
		'inventory:update': { items: string[] };
	};
	callbacks: {
		'inventory:use': { request: { slot: number }; response: { used: boolean } };
		ping: { request: undefined; response: string };
	};
}

function setup(options: Parameters<typeof createBridge<Contract>>[0] = {}) {
	const target = new EventTarget();
	const errors: unknown[] = [];
	const bridge = createBridge<Contract>({
		target,
		onError: (error) => errors.push(error),
		...options
	});
	const send = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }));
	return { bridge, target, send, errors };
}

function json_response(body: unknown, init: ResponseInit = { status: 200 }) {
	return new Response(body === undefined ? '' : JSON.stringify(body), init);
}

afterEach(() => {
	vi.useRealTimers();
	delete window.GetParentResourceName;
});

describe('environment', () => {
	it('detects NUI through GetParentResourceName', () => {
		expect(isNui()).toBe(false);
		expect(getResourceName('fallback')).toBe('fallback');
		window.GetParentResourceName = () => 'my-hud';
		expect(isNui()).toBe(true);
		expect(getResourceName()).toBe('my-hud');
		expect(createBridge({ target: new EventTarget() }).resource).toBe('my-hud');
	});
});

describe('Lua -> NUI messages', () => {
	it('delivers plain { action, data } messages', () => {
		const { bridge, send } = setup();
		const seen: unknown[] = [];
		bridge.on('hud:health', (value) => seen.push(value));
		send({ action: 'hud:health', data: 80 });
		send({ action: 'other', data: 1 });
		expect(seen).toEqual([80]);
	});

	it('uses the whole message when there is no data key, with custom keys', () => {
		const { bridge, send } = setup({ messageKey: 'type' });
		const seen: unknown[] = [];
		bridge.on('hud:health', (value) => seen.push(value));
		send({ type: 'hud:health', hp: 10 });
		expect(seen).toEqual([{ type: 'hud:health', hp: 10 }]);
	});

	it('ignores non-object messages', () => {
		const { bridge, send } = setup();
		const handler = vi.fn();
		bridge.onAny(handler);
		send('hello');
		send(null);
		send(42);
		expect(handler).not.toHaveBeenCalled();
	});

	it('unpacks SvelteFX envelopes and batches in order', () => {
		const { bridge, send } = setup();
		const seen: Array<[string, unknown]> = [];
		bridge.onAny((name, data) => seen.push([name, data]));
		send({ __sfx: 1, action: 'hud:health', data: 50, seq: 1 });
		send({
			__sfx: 1,
			batch: [
				{ action: 'hud:health', data: 40, seq: 2 },
				{ action: 'inventory:update', data: { items: ['bread'] }, seq: 1 }
			]
		});
		expect(seen).toEqual([
			['hud:health', 50],
			['hud:health', 40],
			['inventory:update', { items: ['bread'] }]
		]);
	});

	it('drops stale and duplicated messages using sequence numbers', () => {
		const { bridge, send } = setup({ inspect: true });
		const seen: number[] = [];
		bridge.on('hud:health', (value) => seen.push(value));
		send({ __sfx: 1, action: 'hud:health', data: 10, seq: 5 });
		send({ __sfx: 1, action: 'hud:health', data: 10, seq: 5 }); // duplicate
		send({ __sfx: 1, action: 'hud:health', data: 99, seq: 3 }); // stale
		send({ __sfx: 1, action: 'hud:health', data: 20, seq: 6 });
		expect(seen).toEqual([10, 20]);
		expect(bridge.inspector!.entries.filter((e) => e.kind === 'dropped')).toHaveLength(2);
	});

	it('isolates a throwing handler from the others', () => {
		const { bridge, send, errors } = setup();
		const second = vi.fn();
		bridge.on('hud:health', () => {
			throw new Error('boom');
		});
		bridge.on('hud:health', second);
		send({ action: 'hud:health', data: 1 });
		expect(second).toHaveBeenCalledWith(1, 'hud:health');
		expect(errors).toHaveLength(1);
	});

	it('unsubscribes and resolves once()', async () => {
		const { bridge, send } = setup();
		const handler = vi.fn();
		const off = bridge.on('hud:health', handler);
		const next = bridge.once('hud:health');
		send({ action: 'hud:health', data: 1 });
		off();
		send({ action: 'hud:health', data: 2 });
		expect(handler).toHaveBeenCalledTimes(1);
		await expect(next).resolves.toBe(1);

		const controller = new AbortController();
		const cancelled = bridge.once('hud:health', { signal: controller.signal });
		controller.abort();
		await expect(cancelled).rejects.toBeInstanceOf(NuiAbortError);
	});
});

describe('handler lists', () => {
	it('delivers events named like Object.prototype members', async () => {
		const { bridge, send, errors } = setup({ validators: { events: {} } });
		const seen: string[] = [];
		bridge.onAny((name) => seen.push(name));
		send({ action: 'constructor', data: 1 });
		send({ action: 'toString', data: 2 });
		expect(seen).toEqual(['constructor', 'toString']);
		expect(errors).toEqual([]);

		bridge.mock.callback('constructor' as any, () => 'ok');
		await expect(bridge.call('constructor' as any)).resolves.toBe('ok');
	});

	it('lets a handler unsubscribe itself or others during delivery', () => {
		const { bridge, send } = setup();
		const calls: string[] = [];
		const off_a = bridge.on('hud:health', () => {
			calls.push('a');
			off_a();
			off_b();
		});
		const off_b = bridge.on('hud:health', () => calls.push('b'));
		bridge.on('hud:health', () => calls.push('c'));
		send({ action: 'hud:health', data: 1 });
		send({ action: 'hud:health', data: 2 });
		// like DOM listeners: b was removed before its turn, so it is not called
		expect(calls).toEqual(['a', 'c', 'c']);
	});

	it('removes one registration per unsubscribe, idempotently', () => {
		const { bridge, send } = setup();
		const handler = vi.fn();
		const off1 = bridge.on('hud:health', handler);
		bridge.on('hud:health', handler);
		off1();
		off1();
		send({ action: 'hud:health', data: 1 });
		expect(handler).toHaveBeenCalledTimes(1);
	});
});

describe('on() options', () => {
	it('delivers only the last payload of each frame with coalesce: frame', async () => {
		const { bridge, send } = setup();
		const values: number[] = [];
		bridge.on('hud:health', (value) => values.push(value), { coalesce: 'frame' });
		for (let i = 0; i < 60; i++) send({ action: 'hud:health', data: i });
		expect(values).toEqual([]);
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(values).toEqual([59]);
		send({ action: 'hud:health', data: 7 });
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(values).toEqual([59, 7]);
	});

	it('drops a pending frame value when unsubscribed or disposed', async () => {
		const { bridge, send } = setup();
		const handler = vi.fn();
		const off = bridge.on('hud:health', handler, { coalesce: 'frame' });
		send({ action: 'hud:health', data: 1 });
		off();
		const other = vi.fn();
		bridge.on('hud:health', other, { coalesce: 'frame' });
		send({ action: 'hud:health', data: 2 });
		bridge.dispose();
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(handler).not.toHaveBeenCalled();
		expect(other).not.toHaveBeenCalled();
	});

	it('reports errors thrown by a frame handler', async () => {
		const { bridge, send, errors } = setup();
		const after = vi.fn();
		bridge.on(
			'hud:health',
			() => {
				throw new Error('boom');
			},
			{ coalesce: 'frame' }
		);
		bridge.on('player:update', after, { coalesce: 'frame' });
		send({ action: 'hud:health', data: 1 });
		send({ action: 'player:update', data: { money: 1, job: 'taxi' } });
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(errors).toHaveLength(1);
		expect(after).toHaveBeenCalledTimes(1);
	});

	it('removes the handler when the signal aborts', () => {
		const { bridge, send } = setup();
		const handler = vi.fn();
		const controller = new AbortController();
		bridge.on('hud:health', handler, { signal: controller.signal });
		send({ action: 'hud:health', data: 1 });
		controller.abort();
		send({ action: 'hud:health', data: 2 });
		expect(handler).toHaveBeenCalledTimes(1);

		const late = vi.fn();
		bridge.on('hud:health', late, { signal: controller.signal });
		send({ action: 'hud:health', data: 3 });
		expect(late).not.toHaveBeenCalled();
	});
});

describe('lifecycle diagnostics', () => {
	it('reports once when handlers for one message pile up', () => {
		const contexts: unknown[] = [];
		const messages: string[] = [];
		const { bridge } = setup({
			maxListeners: 3,
			onError: (error, context) => {
				contexts.push(context);
				messages.push((error as Error).message);
			}
		});
		for (let i = 0; i < 6; i++) bridge.on('hud:health', () => {});
		bridge.on('player:update', () => {});
		expect(contexts).toEqual([{ kind: 'lifecycle', name: 'hud:health' }]);
		expect(messages[0]).toMatch(/^4 handlers for "hud:health"/);
	});

	it('does not report handlers that are removed', () => {
		const { bridge, errors } = setup({ maxListeners: 3 });
		for (let i = 0; i < 20; i++) bridge.on('hud:health', () => {})();
		const controller = new AbortController();
		for (let i = 0; i < 20; i++) {
			bridge.on('hud:health', () => {}, { signal: controller.signal });
			controller.abort();
		}
		expect(errors).toEqual([]);
	});

	it('can be turned off, and reports handlers added after dispose()', () => {
		const contexts: unknown[] = [];
		const { bridge } = setup({ maxListeners: 0, onError: (_, context) => contexts.push(context) });
		for (let i = 0; i < 200; i++) bridge.on('hud:health', () => {});
		expect(contexts).toEqual([]);
		bridge.dispose();
		bridge.on('hud:health', () => {});
		bridge.on('hud:health', () => {});
		expect(contexts).toEqual([{ kind: 'lifecycle', name: 'hud:health' }]);
	});
});

describe('validation', () => {
	const is_number = (value: unknown): value is number => typeof value === 'number';

	const player_schema: StandardSchemaV1<unknown, { money: number; job: string }> = {
		'~standard': {
			version: 1,
			vendor: 'test',
			validate(value) {
				const v = value as any;
				if (typeof v?.money !== 'number')
					return { issues: [{ message: 'expected number', path: ['money'] }] };
				return { value: { money: v.money, job: String(v.job) } };
			}
		}
	};

	it('rejects invalid payloads with type guards and Standard Schemas', () => {
		const { bridge, send, errors } = setup({
			inspect: true,
			validators: { events: { 'hud:health': is_number, 'player:update': player_schema } }
		});
		const health = vi.fn();
		const player = vi.fn();
		bridge.on('hud:health', health);
		bridge.on('player:update', player);

		send({ action: 'hud:health', data: 'full' });
		send({ action: 'hud:health', data: 75 });
		send({ action: 'player:update', data: { money: 'lots' } });
		send({ action: 'player:update', data: { money: 5, job: 'police' } });

		expect(health.mock.calls.map((c) => c[0])).toEqual([75]);
		expect(player.mock.calls.map((c) => c[0])).toEqual([{ money: 5, job: 'police' }]);
		expect(errors).toHaveLength(2);
		expect(errors[1]).toBeInstanceOf(NuiValidationError);
		expect((errors[1] as NuiValidationError).issues).toEqual(['money: expected number']);
		expect(bridge.inspector!.entries.filter((e) => e.kind === 'invalid')).toHaveLength(2);
	});

	it('supports asynchronous schemas', async () => {
		const async_schema: StandardSchemaV1<unknown, number> = {
			'~standard': {
				version: 1,
				vendor: 'test',
				validate: async (value) =>
					typeof value === 'number' ? { value } : { issues: [{ message: 'nope' }] }
			}
		};
		const { bridge, send } = setup({ validators: { events: { 'hud:health': async_schema } } });
		const next = bridge.once('hud:health');
		send({ action: 'hud:health', data: 12 });
		await expect(next).resolves.toBe(12);
	});
});

describe('NUI -> Lua calls', () => {
	function nui_setup(
		fetch_impl: (url: string, init: RequestInit) => Promise<Response>,
		extra = {}
	) {
		window.GetParentResourceName = () => 'my-inventory';
		const fetch = vi.fn(fetch_impl);
		return { ...setup({ fetch: fetch as unknown as typeof globalThis.fetch, ...extra }), fetch };
	}

	it('POSTs JSON to https://<resource>/<callback> and unwraps SvelteFX responses', async () => {
		const { bridge, fetch } = nui_setup(async () =>
			json_response({ __sfx: 1, ok: true, data: { used: true } })
		);
		await expect(bridge.call('inventory:use', { slot: 3 })).resolves.toEqual({ used: true });
		const [url, init] = fetch.mock.calls[0];
		expect(url).toBe('https://my-inventory/inventory:use');
		expect(init.method).toBe('POST');
		expect(init.body).toBe('{"slot":3}');
	});

	it('returns raw responses from plain RegisterNUICallback handlers', async () => {
		const { bridge } = nui_setup(async () => json_response('pong'));
		await expect(bridge.call('ping')).resolves.toBe('pong');
	});

	it('handles empty bodies, Lua errors, HTTP errors and invalid JSON', async () => {
		const responses = [
			json_response(undefined),
			json_response({ __sfx: 1, ok: false, error: 'not enough money' }),
			new Response('nope', { status: 404 }),
			new Response('{oops', { status: 200 })
		];
		const { bridge } = nui_setup(async () => responses.shift()!);
		await expect(bridge.call('ping')).resolves.toBeUndefined();
		await expect(bridge.call('ping')).rejects.toThrow('not enough money');
		await expect(bridge.call('ping')).rejects.toThrow(
			/^NUI callback "ping" failed: HTTP 404 \(is it registered in .+ with SvelteFX\.register or RegisterNUICallback\?\)$/
		);
		await expect(bridge.call('ping')).rejects.toThrow('not valid JSON');
	});

	it('times out a callback that never answers', async () => {
		vi.useFakeTimers();
		const { bridge } = nui_setup(
			(_, init) =>
				new Promise((_, reject) =>
					init.signal!.addEventListener('abort', () => reject(new Error('aborted')))
				)
		);
		const result = bridge.call('ping', undefined, { timeout: 500 });
		const assertion = expect(result).rejects.toBeInstanceOf(NuiTimeoutError);
		await vi.advanceTimersByTimeAsync(500);
		await assertion;
	});

	it('cancels with an AbortSignal and when the bridge is disposed', async () => {
		const { bridge } = nui_setup(() => new Promise(() => {}));
		const controller = new AbortController();
		const first = bridge.call('ping', undefined, { signal: controller.signal });
		controller.abort('user left');
		await expect(first).rejects.toBeInstanceOf(NuiAbortError);

		const second = bridge.call('ping');
		bridge.dispose();
		await expect(second).rejects.toBeInstanceOf(NuiAbortError);
		await expect(bridge.call('ping')).rejects.toBeInstanceOf(NuiAbortError);
	});

	it('validates responses', async () => {
		const { bridge } = nui_setup(
			async () => json_response({ __sfx: 1, ok: true, data: { used: 'yes' } }),
			{
				validators: {
					responses: {
						'inventory:use': (v: unknown): v is { used: boolean } =>
							typeof (v as any)?.used === 'boolean'
					}
				}
			}
		);
		await expect(bridge.call('inventory:use', { slot: 1 })).rejects.toBeInstanceOf(
			NuiValidationError
		);
	});

	it('records calls in the inspector', async () => {
		const { bridge } = nui_setup(async () => json_response('pong'), { inspect: { limit: 3 } });
		await bridge.call('ping');
		await bridge.call('ping');
		const kinds = bridge.inspector!.entries.map((e) => e.kind);
		expect(kinds).toEqual(['response', 'call', 'response']);
		expect(bridge.inspector!.entries[2].duration).toBeGreaterThanOrEqual(0);
	});
});

describe('mocks outside FiveM', () => {
	it('answers calls with mock handlers and fails clearly without one', async () => {
		const { bridge } = setup();
		expect(bridge.inNui).toBe(false);
		const off = bridge.mock.callback('inventory:use', ({ slot }) => ({ used: slot === 1 }));
		await expect(bridge.call('inventory:use', { slot: 1 })).resolves.toEqual({ used: true });
		off();
		await expect(bridge.call('inventory:use', { slot: 1 })).rejects.toBeInstanceOf(
			NuiCallbackError
		);
	});

	it('emits fake Lua messages', () => {
		const { bridge } = setup();
		const handler = vi.fn();
		bridge.on('hud:health', handler);
		bridge.mock.emit('hud:health', 33);
		expect(handler).toHaveBeenCalledWith(33, 'hud:health');
	});

	it('ready() is a no-op with mocks and calls sfx:ready in NUI', async () => {
		const { bridge } = setup();
		await expect(bridge.ready()).resolves.toBeUndefined();

		window.GetParentResourceName = () => 'res';
		const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
			json_response({ __sfx: 1, ok: true })
		);
		const nui = createBridge({ target: new EventTarget(), fetch: fetch as any });
		await nui.ready();
		expect(fetch.mock.calls[0][0]).toBe('https://res/sfx:ready');
		expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({ protocol: 1 });
	});
});

describe('stores', () => {
	it('coalesces many messages into one update per frame', () => {
		const { bridge, send } = setup();
		const health = bridge.store('hud:health', 100);
		const values: number[] = [];
		health.subscribe((v) => values.push(v));

		for (let i = 0; i < 60; i++) send({ action: 'hud:health', data: i });
		expect(health.current).toBe(100);
		health.flush();
		expect(health.current).toBe(59);
		expect(values).toEqual([100, 59]);
	});

	it('applies the frame update automatically', async () => {
		const { bridge, send } = setup();
		const health = bridge.store('hud:health', 100);
		send({ action: 'hud:health', data: 1 });
		send({ action: 'hud:health', data: 2 });
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(health.current).toBe(2);
	});

	it('merges partial object updates, including within one frame', () => {
		const { bridge, send } = setup();
		const player = bridge.store(
			'player:update',
			{ money: 0, job: 'unemployed' },
			{ mode: 'merge' }
		);
		send({ action: 'player:update', data: { money: 10 } });
		send({ action: 'player:update', data: { job: 'police' } });
		player.flush();
		expect(player.current).toEqual({ money: 10, job: 'police' });
	});

	it('applies immediately with coalesce none and honours equals', () => {
		const { bridge, send } = setup();
		const player = bridge.store(
			'player:update',
			{ money: 0, job: 'a' },
			{ coalesce: 'none', equals: (a, b) => a.money === b.money && a.job === b.job }
		);
		const run = vi.fn();
		player.subscribe(run);
		send({ action: 'player:update', data: { money: 0, job: 'a' } });
		send({ action: 'player:update', data: { money: 1, job: 'a' } });
		expect(run).toHaveBeenCalledTimes(2); // initial + one real change
		expect(player.current.money).toBe(1);
	});

	it('stops listening once disposed', () => {
		const { bridge, send } = setup();
		const health = bridge.store('hud:health', 1, { coalesce: 'none' });
		health.dispose();
		send({ action: 'hud:health', data: 2 });
		expect(health.current).toBe(1);
	});
});

describe('visibility', () => {
	it('follows sfx:visible and asks Lua to close on Escape', async () => {
		const { bridge, send } = setup();
		const close = vi.fn(() => null);
		bridge.mock.callback('sfx:close' as any, close);
		const visible = bridge.visibility();

		expect(visible.current).toBe(false);
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		expect(close).not.toHaveBeenCalled();

		send({ __sfx: 1, action: 'sfx:visible', data: true, seq: 1 });
		expect(visible.current).toBe(true);

		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		expect(visible.current).toBe(false);
		await Promise.resolve();
		expect(close).toHaveBeenCalledTimes(1);

		visible.dispose();
		send({ __sfx: 1, action: 'sfx:visible', data: true, seq: 2 });
		expect(visible.current).toBe(false);
	});
});

describe('visibility without Lua', () => {
	it('closes without a registered sfx:close mock outside FiveM', async () => {
		const { bridge, send, errors } = setup();
		const visible = bridge.visibility();
		send({ action: 'sfx:visible', data: true });
		await visible.close();
		expect(visible.current).toBe(false);
		expect(errors).toEqual([]);
	});
});

describe('dispose', () => {
	it('removes the message listener and every handler', () => {
		const { bridge, send } = setup();
		const handler = vi.fn();
		bridge.on('hud:health', handler);
		const store = bridge.store('hud:health', 0, { coalesce: 'none' });
		bridge.dispose();
		send({ action: 'hud:health', data: 5 });
		expect(handler).not.toHaveBeenCalled();
		expect(store.current).toBe(0);
		expect(bridge.disposed).toBe(true);
		bridge.dispose(); // idempotent
	});
});
