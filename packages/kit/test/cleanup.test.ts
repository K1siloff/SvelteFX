// After `dispose()` or `cancel()`, nothing of the kit may still wait or tick: a page is
// reloaded on every `restart <resource>`, and screens come and go.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridge } from '@sveltefx/fivem-bridge';
import { createNotifications, createResource, createState, memoryStorage } from '../src/index.js';

afterEach(() => {
	vi.useRealTimers();
});

describe('cleanup', () => {
	it('notifications stop their timers and their Lua listener', () => {
		vi.useFakeTimers();
		const target = new EventTarget();
		const bridge = createBridge({ target, useMocks: false, fetch: vi.fn() as never });
		const notifications = createNotifications({ duration: 3000 });
		const off = notifications.listen(bridge, 'notify');
		notifications.push('Saved');
		notifications.push({ message: 'Paused', duration: 5000 });
		notifications.pause(notifications.current[1].id);
		expect(vi.getTimerCount()).toBe(1);

		notifications.dispose();
		off();
		expect(vi.getTimerCount()).toBe(0);
		target.dispatchEvent(new MessageEvent('message', { data: { action: 'notify', data: 'late' } }));
		expect(notifications.current.map((n) => n.message)).toEqual(['Saved', 'Paused']);
		bridge.dispose();
	});

	it('a persisted state saves what is pending and stops its timer', async () => {
		vi.useFakeTimers();
		const storage = memoryStorage();
		const state = createState({ volume: 5 }, { persist: { storage, key: 'audio', debounce: 500 } });
		await state.ready;
		state.set({ volume: 8 });
		expect(vi.getTimerCount()).toBe(1);
		await state.dispose();
		expect(vi.getTimerCount()).toBe(0);
		expect(JSON.parse(String(storage.get('audio')))).toMatchObject({ d: { volume: 8 } });
	});

	it('cancelling a resource aborts the request and its retry delay', async () => {
		vi.useFakeTimers();
		const signals: AbortSignal[] = [];
		const resource = createResource(
			(_: void, signal) => {
				signals.push(signal);
				return Promise.reject(new Error('Lua did not answer'));
			},
			{ retry: 3, retryDelay: 10_000 }
		);
		const loading = resource.load().catch(() => {});
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.getTimerCount()).toBe(1); // waiting before the first retry

		resource.cancel();
		await loading;
		expect(vi.getTimerCount()).toBe(0);
		expect(signals.every((signal) => signal.aborted)).toBe(true);
		expect(resource.current.status).toBe('idle');
	});
});
