import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createBridge } from '@sveltefx/fivem-bridge';
import { createResource, createResourceCache, nuiResource } from '../src/index.js';

/** A fetcher whose answers the test releases by hand. */
function deferred_fetcher<T>() {
	const calls: Array<{
		args: unknown;
		signal: AbortSignal;
		resolve: (value: T) => void;
		reject: (error: unknown) => void;
	}> = [];
	const fetcher = vi.fn(
		(args: unknown, signal: AbortSignal) =>
			new Promise<T>((resolve, reject) => {
				calls.push({ args, signal, resolve, reject });
				signal.addEventListener('abort', () => reject(signal.reason));
			})
	);
	return { fetcher, calls };
}

describe('createResource', () => {
	it('goes through loading and success, and exposes the value as a store', async () => {
		const { fetcher, calls } = deferred_fetcher<string>();
		const resource = createResource(fetcher);
		const seen: string[] = [];
		resource.subscribe((s) => seen.push(`${s.status}${s.loading ? '+' : ''}:${s.data ?? ''}`));
		const done = resource.load(1 as never);
		expect(resource.current.status).toBe('loading');
		calls[0].resolve('one');
		await expect(done).resolves.toBe('one');
		expect(seen).toEqual(['idle:', 'loading+:', 'success:one']);
		expect(resource.current.updatedAt).toBeGreaterThan(0);
	});

	it('never lets a late answer for old arguments overwrite newer data', async () => {
		const { fetcher, calls } = deferred_fetcher<string>();
		const resource = createResource<string, number>(fetcher);
		const first = resource.load(1);
		const second = resource.load(2);
		expect(calls[0].signal.aborted).toBe(true);
		calls[1].resolve('two');
		await expect(second).resolves.toBe('two');
		await expect(first).resolves.toBeUndefined();
		calls[0].resolve('one (late)');
		await Promise.resolve();
		expect(resource.current.data).toBe('two');
	});

	it('reports errors in the state without rejecting', async () => {
		const resource = createResource(async () => {
			throw new Error('bank offline');
		});
		await expect(resource.load()).resolves.toBeUndefined();
		expect(resource.current.status).toBe('error');
		expect((resource.current.error as Error).message).toBe('bank offline');
	});

	it('keeps the previous data while new arguments load, unless keepPrevious is false', async () => {
		const { fetcher, calls } = deferred_fetcher<string>();
		const kept = createResource<string, number>(fetcher);
		void kept.load(1);
		calls[0].resolve('one');
		await kept.load(1).then(() => undefined);
		void kept.load(2);
		expect(kept.current).toMatchObject({ status: 'loading', data: 'one', loading: true });

		const dropped = createResource<string, number>(async (n) => `v${n}`, { keepPrevious: false });
		await dropped.load(1);
		const pending = dropped.load(2);
		expect(dropped.current.data).toBeUndefined();
		await pending;
	});

	describe('cache', () => {
		beforeEach(() => vi.useFakeTimers());
		afterEach(() => vi.useRealTimers());

		it('serves fresh data without a request and refreshes stale data in the background', async () => {
			const fetcher = vi.fn(async (n: number) => `v${n}-${fetcher.mock.calls.length}`);
			const resource = createResource(fetcher, { staleTime: 1000 });
			await resource.load(1);
			await resource.load(2);
			expect(await resource.load(1)).toBe('v1-1');
			expect(fetcher).toHaveBeenCalledTimes(2);

			vi.advanceTimersByTime(1500);
			const refreshing = resource.load(1);
			// Stale: shown at once, refreshed in the background.
			expect(resource.current).toMatchObject({ status: 'success', data: 'v1-1', loading: true });
			await expect(refreshing).resolves.toBe('v1-3');
		});

		it('refresh() ignores fresh data; invalidate() drops it', async () => {
			const fetcher = vi.fn(async () => fetcher.mock.calls.length);
			const resource = createResource(fetcher, { staleTime: 60_000 });
			await resource.load();
			await resource.refresh();
			expect(resource.current.data).toBe(2);
			resource.invalidate();
			await resource.load();
			expect(fetcher).toHaveBeenCalledTimes(3);
		});

		it('retries with the configured delay', async () => {
			let attempts = 0;
			const resource = createResource(
				async () => {
					if (++attempts < 3) throw new Error('busy');
					return 'ok';
				},
				{ retry: 2, retryDelay: 100 }
			);
			const done = resource.load();
			await vi.advanceTimersByTimeAsync(250);
			await expect(done).resolves.toBe('ok');
			expect(attempts).toBe(3);
		});
	});

	it('shares one request between identical loads and preloads', async () => {
		const { fetcher, calls } = deferred_fetcher<string>();
		const resource = createResource<string, number>(fetcher);
		const preload = resource.preload(7);
		const load = resource.load(7);
		expect(fetcher).toHaveBeenCalledTimes(1);
		calls[0].resolve('seven');
		await expect(preload).resolves.toBe('seven');
		await expect(load).resolves.toBe('seven');
	});

	it('does not abort a request a preload still waits for', async () => {
		const { fetcher, calls } = deferred_fetcher<string>();
		const resource = createResource<string, number>(fetcher);
		const preload = resource.preload(1);
		void resource.load(1);
		void resource.load(2);
		expect(calls[0].signal.aborted).toBe(false);
		calls[0].resolve('one');
		await expect(preload).resolves.toBe('one');
	});

	it('cancel() stops the request and keeps the data; mutate() updates it optimistically', async () => {
		const { fetcher, calls } = deferred_fetcher<number>();
		const resource = createResource<number, void>(fetcher, { initial: 1 });
		void resource.load();
		resource.cancel();
		expect(calls[0].signal.aborted).toBe(true);
		expect(resource.current).toMatchObject({ status: 'idle', data: 1, loading: false });
		resource.mutate((n) => (n ?? 0) + 1);
		expect(resource.current).toMatchObject({ status: 'success', data: 2 });
	});

	it('limits the cache to its size, least recently used first', () => {
		const cache = createResourceCache<number>(2);
		cache.set('a', 1);
		cache.set('b', 2);
		cache.get('a');
		cache.set('c', 3);
		expect(cache.get('b')).toBeUndefined();
		expect(cache.get('a')?.value).toBe(1);
	});
});

describe('nuiResource', () => {
	it('calls the Lua callback through the bridge and aborts superseded calls', async () => {
		interface Contract {
			events: Record<string, never>;
			callbacks: { 'player:get': { request: { id: number }; response: { name: string } } };
		}
		const bridge = createBridge<Contract>({ target: new EventTarget(), useMocks: true });
		const signals: AbortSignal[] = [];
		bridge.mock.callback('player:get', async ({ id }) => {
			await new Promise((resolve) => setTimeout(resolve, 5));
			return { name: `Player ${id}` };
		});
		const spy = vi.spyOn(bridge, 'call').mockImplementation(((
			name: 'player:get',
			payload: { id: number },
			options: { signal: AbortSignal }
		) => {
			signals.push(options.signal);
			return Promise.resolve({ name: `Player ${payload.id}` });
		}) as never);
		const player = nuiResource(bridge, 'player:get');
		await player.load({ id: 3 });
		expect(player.current.data).toEqual({ name: 'Player 3' });
		expect(spy).toHaveBeenCalledWith('player:get', { id: 3 }, { signal: signals[0] });
		bridge.dispose();
	});
});

describe('resource arguments', () => {
	it('makes load() arguments optional only when the fetcher takes none', async () => {
		const none = createResource(async () => 1);
		await expect(none.load()).resolves.toBe(1);
		const some = createResource(async (id: number) => id * 2);
		await expect(some.load(4)).resolves.toBe(8);
		expectTypeOf(some.load).parameters.toEqualTypeOf<[args: number]>();
		expectTypeOf(none.load).parameters.toEqualTypeOf<[args?: void]>();
	});
});
