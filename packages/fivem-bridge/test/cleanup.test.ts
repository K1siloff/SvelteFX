// @vitest-environment jsdom
// A page is reloaded on every `restart <resource>`, and components come and go: after
// `dispose()`, nothing of a bridge may still listen, wait or tick.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridge, forwardErrors, NuiAbortError } from '../src/index.js';

/** Counts the listeners added to `target` and not removed yet. */
function track_listeners(target: EventTarget) {
	const live = new Set<unknown>();
	const add = target.addEventListener.bind(target);
	const remove = target.removeEventListener.bind(target);
	vi.spyOn(target, 'addEventListener').mockImplementation((type, listener, options) => {
		live.add(listener);
		add(type, listener, options);
	});
	vi.spyOn(target, 'removeEventListener').mockImplementation((type, listener, options) => {
		live.delete(listener);
		remove(type, listener, options);
	});
	return live;
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('dispose', () => {
	it('leaves no listener, timer, frame or pending promise behind', async () => {
		vi.useFakeTimers();
		const target = new EventTarget();
		const on_target = track_listeners(target);
		const on_window = track_listeners(window);

		// a fetch that only ends when its request is aborted, like a Lua callback that never answers
		const fetch = vi.fn(
			(_url: string, init: RequestInit) =>
				new Promise<Response>((_, reject) => {
					init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		);
		const bridge = createBridge({ target, fetch: fetch as never, useMocks: false, resource: 'r' });

		bridge.on('hud:speed', () => {}, { coalesce: 'frame' });
		bridge.onAny(() => {});
		const store = bridge.store('hud:health', 0);
		store.subscribe(() => {});
		const items: Array<{ id: number }> = [];
		bridge.sync('inventory:set', items, { key: 'id', coalesce: 'frame' });
		bridge.visibility();
		forwardErrors(bridge);
		const next = bridge.once('bank:open');
		const call = bridge.call('bank:balance', {}, { timeout: 30_000 });
		const outcomes = Promise.allSettled([next, call]);

		// work waiting for the next frame
		target.dispatchEvent(new MessageEvent('message', { data: { action: 'hud:speed', data: 1 } }));
		target.dispatchEvent(new MessageEvent('message', { data: { action: 'hud:health', data: 9 } }));
		expect(on_target.size).toBeGreaterThan(0);
		expect(on_window.size).toBeGreaterThan(0);
		expect(vi.getTimerCount()).toBeGreaterThan(0);

		bridge.dispose();

		expect(on_target.size).toBe(0);
		expect(on_window.size).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
		const [once_result, call_result] = await outcomes;
		expect(once_result.status === 'rejected' && once_result.reason).toBeInstanceOf(NuiAbortError);
		expect(call_result.status === 'rejected' && call_result.reason).toBeInstanceOf(NuiAbortError);
		expect(store.current).toBe(0); // the pending frame was dropped, not applied later
	});

	it('rejects once() at once on a disposed bridge, and once() cleans up after itself', async () => {
		const target = new EventTarget();
		const on_target = track_listeners(target);
		const bridge = createBridge({ target, useMocks: false, fetch: vi.fn() as never });
		const listeners = on_target.size; // the bridge's own message listener

		const next = bridge.once('bank:open');
		target.dispatchEvent(new MessageEvent('message', { data: { action: 'bank:open', data: 7 } }));
		expect(await next).toBe(7);
		const controller = new AbortController();
		const aborted = bridge.once('bank:open', { signal: controller.signal });
		controller.abort('closed');
		await expect(aborted).rejects.toBeInstanceOf(NuiAbortError);
		expect(on_target.size).toBe(listeners);

		bridge.dispose();
		await expect(bridge.once('bank:open')).rejects.toBeInstanceOf(NuiAbortError);
	});

	it('can be created and disposed many times, as a page reloaded by restarts', () => {
		const target = new EventTarget();
		const on_target = track_listeners(target);
		const on_window = track_listeners(window);
		for (let i = 0; i < 50; i++) {
			const bridge = createBridge({ target, useMocks: false, fetch: vi.fn() as never });
			bridge.visibility();
			bridge.store('hud:health', 0);
			forwardErrors(bridge);
			bridge.dispose();
		}
		expect(on_target.size).toBe(0);
		expect(on_window.size).toBe(0);
	});

	it('runs onDispose callbacks once, and at once on a disposed bridge', () => {
		const bridge = createBridge({
			target: new EventTarget(),
			useMocks: false,
			fetch: vi.fn() as never
		});
		const first = vi.fn();
		const removed = vi.fn();
		bridge.onDispose(first);
		bridge.onDispose(removed)();
		bridge.dispose();
		bridge.dispose();
		expect(first).toHaveBeenCalledTimes(1);
		expect(removed).not.toHaveBeenCalled();
		const late = vi.fn();
		bridge.onDispose(late);
		expect(late).toHaveBeenCalledTimes(1);
	});
});
