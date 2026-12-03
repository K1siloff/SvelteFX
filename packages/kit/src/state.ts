import { registerDevtools, type StateChange } from './devtools.js';
import type { StorageAdapter } from './storage.js';
import { create_store, select, type ReadableValue } from './store.js';

/** Runs before every change. Return the value to commit (possibly changed); throw to refuse it. */
export type StateMiddleware<T> = (change: { previous: T; next: T; action: string }) => T;

export interface PersistOptions<T> {
	storage: StorageAdapter;
	key: string;
	/** Stored with the data. When the stored version differs, `migrate` converts the old data. */
	version?: number;
	migrate?: (data: unknown, version: number) => T;
	/** Part of the state to save. Default: all of it. Restored values are merged into `initial`. */
	pick?: (state: T) => unknown;
	/** Wait this long (ms) after the last change before saving. Default `100`. */
	debounce?: number;
}

export interface StateOptions<T> {
	/** Name shown in the DevTools panel. A named state is registered there. */
	name?: string;
	/** Keep the last `n` values for `undo` / `redo`. Default `0` (no history). */
	history?: number;
	persist?: PersistOptions<T>;
	middleware?: ReadonlyArray<StateMiddleware<T>>;
	/** When a new value counts as unchanged. Default `Object.is`. */
	equals?: (a: T, b: T) => boolean;
	/** Called when persistence fails to load or save. Default `console.error`. */
	onError?: (error: unknown) => void;
}

export interface State<T> extends ReadableValue<T> {
	set(value: T, action?: string): void;
	update(updater: (value: T) => T, action?: string): void;
	/** Shallow merge, for object states. */
	patch(partial: Partial<T>, action?: string): void;
	/** Store of `selector(state)` that notifies only when the selected value changes. */
	select<R>(selector: (value: T) => R, equals?: (a: R, b: R) => boolean): ReadableValue<R>;
	/** Deep copy of the current value. */
	snapshot(): T;
	/** Sets a snapshot back (recorded in the history like any change). */
	restore(snapshot: T): void;
	undo(): void;
	redo(): void;
	/** Number of values available to `undo` and `redo`. */
	readonly history: ReadableValue<{ past: number; future: number }>;
	/** Back to `initial` (recorded in the history). */
	reset(): void;
	/** Resolves when the persisted value, if any, has been loaded. */
	readonly ready: Promise<void>;
	/** Saves now, stops saving and leaves the DevTools panel. */
	dispose(): Promise<void>;
}

const default_on_error = (error: unknown) => {
	// eslint-disable-next-line no-console
	console.error('[sveltefx/kit] state persistence failed', error);
};

const is_plain_object = (value: unknown): value is Record<string, unknown> =>
	value !== null &&
	typeof value === 'object' &&
	(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

/**
 * Global state for a NUI page: a Svelte store (`$state`-free, works in any module) with selectors
 * that only notify on change, snapshots, undo/redo history, middleware and persistence to
 * `localStorage` or the resource KVP.
 *
 * Values are treated as immutable: change them with `set`, `update` or `patch`, never in place.
 */
export function createState<T>(initial: T, options: StateOptions<T> = {}): State<T> {
	const equals = options.equals ?? Object.is;
	const limit = Math.max(0, options.history ?? 0);
	const middleware = options.middleware ?? [];
	const persist = options.persist;
	const on_error = options.onError ?? default_on_error;

	const store = create_store(initial, equals);
	const counts = create_store(
		{ past: 0, future: 0 },
		(a, b) => a.past === b.past && a.future === b.future
	);
	const past: T[] = [];
	let future: T[] = [];
	let save_timer: ReturnType<typeof setTimeout> | null = null;
	let disposed = false;
	// A change made before the persisted value is loaded wins over it.
	let changed_before_ready = false;

	const sync_counts = () => counts.set({ past: past.length, future: future.length });

	const change_listeners = new Set<(change: StateChange) => void>();
	function report(action: string) {
		if (change_listeners.size === 0) return;
		const change = { action, value: store.current, time: performance.now() };
		for (const listener of change_listeners) listener(change);
	}

	function commit(next: T, action: string, record = true) {
		const previous = store.current;
		for (const fn of middleware) next = fn({ previous, next, action });
		if (equals(previous, next)) return;
		if (record && limit > 0) {
			past.push(previous);
			if (past.length > limit) past.shift();
			future = [];
		}
		changed_before_ready = true;
		store.set(next);
		if (limit > 0) sync_counts();
		schedule_save();
		report(action);
	}

	function save_now() {
		if (persist === undefined || disposed) return;
		const value = persist.pick ? persist.pick(store.current) : store.current;
		const payload = JSON.stringify({ v: persist.version ?? 0, d: value });
		try {
			const result = persist.storage.set(persist.key, payload);
			if (result instanceof Promise) result.catch(on_error);
		} catch (error) {
			on_error(error);
		}
	}

	function schedule_save() {
		if (persist === undefined) return;
		if (save_timer !== null) clearTimeout(save_timer);
		save_timer = setTimeout(() => {
			save_timer = null;
			save_now();
		}, persist.debounce ?? 100);
	}

	function apply_loaded(raw: string | null | undefined) {
		if (raw == null || persist === undefined || changed_before_ready) return;
		const stored = JSON.parse(raw) as { v?: number; d?: unknown };
		const version = persist.version ?? 0;
		const data =
			stored.v === version
				? stored.d
				: persist.migrate
					? persist.migrate(stored.d, stored.v ?? 0)
					: undefined;
		if (data === undefined) return;
		const value = (
			is_plain_object(initial) && is_plain_object(data) ? { ...initial, ...data } : data
		) as T;
		store.set(value);
		report('load');
	}

	let ready: Promise<void> = Promise.resolve();
	if (persist !== undefined) {
		try {
			const raw = persist.storage.get(persist.key);
			if (raw instanceof Promise) {
				ready = raw.then(
					(value) => {
						try {
							apply_loaded(value);
						} catch (error) {
							on_error(error);
						}
					},
					(error) => on_error(error)
				);
			} else {
				apply_loaded(raw);
			}
		} catch (error) {
			on_error(error);
		}
	}

	/** Undo / redo: moves the current value to `to` and the last value of `from` in its place. */
	function move(from: T[], to: T[], action: string) {
		const value = from.pop() as T;
		to.push(store.current);
		store.set(value);
		sync_counts();
		schedule_save();
		report(action);
	}

	const history: ReadableValue<{ past: number; future: number }> = {
		subscribe: counts.subscribe,
		get current() {
			return counts.current;
		}
	};

	const state: State<T> = {
		subscribe: store.subscribe,
		get current() {
			return store.current;
		},
		set: (value, action = 'set') => commit(value, action),
		update: (updater, action = 'update') => commit(updater(store.current), action),
		patch: (partial, action = 'patch') => commit({ ...store.current, ...partial }, action),
		select: (selector, select_equals) => select(store, selector, select_equals),
		snapshot: () => structuredClone(store.current),
		restore: (snapshot) => commit(structuredClone(snapshot), 'restore'),
		undo() {
			if (past.length > 0) move(past, future, 'undo');
		},
		redo() {
			if (future.length > 0) move(future, past, 'redo');
		},
		history,
		reset: () => commit(initial, 'reset'),
		ready,
		dispose() {
			if (save_timer !== null) {
				clearTimeout(save_timer);
				save_timer = null;
				save_now();
			}
			disposed = true;
			unregister();
			return Promise.resolve();
		}
	};

	const unregister =
		options.name === undefined
			? () => {}
			: registerDevtools({
					name: options.name,
					store: state as ReadableValue<unknown>,
					history: limit > 0 ? history : undefined,
					undo: limit > 0 ? state.undo : undefined,
					redo: limit > 0 ? state.redo : undefined,
					restore: (snapshot) => state.restore(snapshot as T),
					changes(listener) {
						change_listeners.add(listener);
						return () => change_listeners.delete(listener);
					}
				});

	return state;
}
