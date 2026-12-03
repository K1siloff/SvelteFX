import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createState, devtoolsStates, memoryStorage, select } from '../src/index.js';

describe('createState', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('is a store that notifies only on change', () => {
		const state = createState({ money: 0, job: 'none' });
		const seen: number[] = [];
		state.subscribe((value) => seen.push(value.money));
		state.patch({ money: 10 });
		state.set(state.current);
		expect(seen).toEqual([0, 10]);
	});

	it('select() notifies only when the selected value changes', () => {
		const state = createState({ money: 0, job: 'none' });
		const jobs: string[] = [];
		const job = state.select((value) => value.job);
		const stop = job.subscribe((value) => jobs.push(value));
		state.patch({ money: 1 });
		state.patch({ money: 2 });
		state.patch({ job: 'police' });
		expect(jobs).toEqual(['none', 'police']);
		expect(job.current).toBe('police');
		stop();
		state.patch({ job: 'ems' });
		expect(job.current).toBe('ems');
	});

	it('select() works on any store and stops listening without subscribers', () => {
		let listeners = 0;
		const source = {
			subscribe(run: (value: number) => void) {
				listeners++;
				run(4);
				return () => listeners--;
			}
		};
		const doubled = select(source, (n) => n * 2);
		const stop = doubled.subscribe(() => {});
		expect(listeners).toBe(1);
		stop();
		expect(listeners).toBe(0);
		expect(doubled.current).toBe(8);
	});

	it('undo / redo within the history limit', () => {
		const state = createState(0, { history: 2 });
		const counts: string[] = [];
		state.history.subscribe(({ past, future }) => counts.push(`${past}/${future}`));
		state.set(1);
		state.set(2);
		state.set(3);
		state.undo();
		state.undo();
		state.undo(); // nothing left: the limit kept two values
		expect(state.current).toBe(1);
		state.redo();
		expect(state.current).toBe(2);
		state.set(9); // a new change drops the redo stack
		state.redo();
		expect(state.current).toBe(9);
		expect(counts.at(-1)).toBe('2/0');
	});

	it('snapshot() is a deep copy and restore() is recorded', () => {
		const state = createState({ items: [{ count: 1 }] }, { history: 5 });
		const snapshot = state.snapshot();
		snapshot.items[0].count = 50;
		expect(state.current.items[0].count).toBe(1);
		state.restore(snapshot);
		expect(state.current.items[0].count).toBe(50);
		state.undo();
		expect(state.current.items[0].count).toBe(1);
	});

	it('runs middleware, which can change or refuse a value', () => {
		const actions: string[] = [];
		const state = createState(0, {
			middleware: [
				({ next, action }) => {
					actions.push(action);
					if (next < 0) throw new RangeError('negative');
					return Math.min(next, 100);
				}
			]
		});
		state.set(500, 'deposit');
		expect(state.current).toBe(100);
		expect(() => state.set(-1)).toThrow(RangeError);
		expect(state.current).toBe(100);
		expect(actions).toEqual(['deposit', 'set']);
	});

	it('persists with a version and migrates old data', async () => {
		const storage = memoryStorage();
		const a = createState({ volume: 5, theme: 'dark' }, { persist: { storage, key: 'settings' } });
		a.patch({ volume: 8 });
		vi.advanceTimersByTime(150);
		expect(JSON.parse(storage.get('settings') as string)).toEqual({
			v: 0,
			d: { volume: 8, theme: 'dark' }
		});

		// Restored values are merged into the initial value (a new field keeps its default).
		const b = createState(
			{ volume: 5, theme: 'dark', hud: true },
			{ persist: { storage, key: 'settings' } }
		);
		expect(b.current).toEqual({ volume: 8, theme: 'dark', hud: true });

		const c = createState(
			{ volume: 0, theme: 'light' },
			{
				persist: {
					storage,
					key: 'settings',
					version: 2,
					migrate: (data) => ({ ...(data as object), theme: 'migrated' }) as never
				}
			}
		);
		expect(c.current).toEqual({ volume: 8, theme: 'migrated' });
		await a.dispose();
	});

	it('loads asynchronous storage without overwriting a change made meanwhile', async () => {
		vi.useRealTimers();
		const slow = {
			get: () => new Promise<string>((resolve) => setTimeout(() => resolve('{"v":0,"d":5}'), 5)),
			set: vi.fn(),
			remove: vi.fn()
		};
		const loaded = createState(0, { persist: { storage: slow, key: 'k' } });
		await loaded.ready;
		expect(loaded.current).toBe(5);

		const changed = createState(0, { persist: { storage: slow, key: 'k', debounce: 0 } });
		changed.set(7);
		await changed.ready;
		expect(changed.current).toBe(7);
	});

	it('reports storage errors instead of throwing', () => {
		const errors: unknown[] = [];
		const broken = {
			get: () => 'not json',
			set: () => {
				throw new Error('quota');
			},
			remove: () => {}
		};
		const state = createState(1, {
			persist: { storage: broken, key: 'k' },
			onError: (e) => errors.push(e)
		});
		state.set(2);
		vi.advanceTimersByTime(150);
		expect(errors).toHaveLength(2);
	});

	it('registers named states for the DevTools panel', async () => {
		const state = createState({ a: 1 }, { name: 'inventory', history: 3 });
		const entry = devtoolsStates.current.get('inventory');
		expect(entry?.store.current).toEqual({ a: 1 });
		const actions: string[] = [];
		const stop = entry?.changes?.((change) => actions.push(change.action));
		state.set({ a: 2 });
		state.patch({ a: 3 }, 'buy');
		state.set(state.current); // same value: not a change, not reported
		entry?.undo?.();
		entry?.undo?.();
		entry?.redo?.();
		entry?.restore?.({ a: 9 });
		stop?.();
		state.set({ a: 1 });
		expect(actions).toEqual(['set', 'buy', 'undo', 'undo', 'redo', 'restore']);
		expect(state.current).toEqual({ a: 1 });
		await state.dispose();
		expect(devtoolsStates.current.has('inventory')).toBe(false);
	});
});
