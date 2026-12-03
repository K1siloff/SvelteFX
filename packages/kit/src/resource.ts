import type {
	Bridge,
	BridgeContract,
	CallbackName,
	CallbackRequest,
	CallbackResponse
} from '@sveltefx/fivem-bridge';
import { create_store, type ReadableValue } from './store.js';

export type ResourceStatus = 'idle' | 'loading' | 'success' | 'error';

export interface ResourceState<T> {
	/**
	 * Outcome for the arguments of the last `load`: `'loading'` until it has data for them,
	 * then `'success'` or `'error'`. `'idle'` before the first load and after `cancel()`.
	 */
	readonly status: ResourceStatus;
	/** Last data received. With `keepPrevious` (default) it stays visible while new arguments load. */
	readonly data: T | undefined;
	readonly error: unknown;
	/** `true` while a request runs, also when refreshing data already shown. */
	readonly loading: boolean;
	/** `Date.now()` when `data` was received, `0` if never. */
	readonly updatedAt: number;
}

export interface ResourceCacheEntry<T> {
	value: T;
	time: number;
}

export interface ResourceCache<T> {
	get(key: string): ResourceCacheEntry<T> | undefined;
	set(key: string, value: T): void;
	delete(key: string): void;
	clear(): void;
}

/** In-memory cache keeping the `max` most recently used entries. Share it between resources if needed. */
export function createResourceCache<T>(max = 50): ResourceCache<T> {
	const entries = new Map<string, ResourceCacheEntry<T>>();
	return {
		get(key) {
			const entry = entries.get(key);
			if (entry !== undefined) {
				entries.delete(key);
				entries.set(key, entry);
			}
			return entry;
		},
		set(key, value) {
			entries.delete(key);
			entries.set(key, { value, time: Date.now() });
			while (entries.size > max) entries.delete(entries.keys().next().value as string);
		},
		delete: (key) => void entries.delete(key),
		clear: () => entries.clear()
	};
}

export interface ResourceOptions<T, A> {
	/** Data shown before the first load. */
	initial?: T;
	/** Cache key of a set of arguments. Default: `JSON.stringify(args)`. */
	key?: (args: A) => string;
	/** `false` disables caching. Default: a private cache of 50 entries. */
	cache?: ResourceCache<T> | false;
	/**
	 * How long (ms) cached data is fresh. Fresh data is used without a request; stale data is
	 * shown at once and refreshed in the background. Default `0`: always refreshed.
	 */
	staleTime?: number;
	/** Retries after a failed request. Default `0`. */
	retry?: number;
	/** Delay before retry `attempt` (0-based), in ms. Default: 250 ms doubled each time. */
	retryDelay?: number | ((attempt: number) => number);
	/** Keep the previous data visible while other arguments load. Default `true`. */
	keepPrevious?: boolean;
}

/** Arguments of `load` / `preload`: optional when the fetcher takes none (`void` or `undefined`). */
export type ResourceArgs<A> = [A] extends [void | undefined] ? [args?: A] : [args: A];

export interface Resource<T, A = void> extends ReadableValue<ResourceState<T>> {
	/**
	 * Loads data for `args`. A newer `load` cancels this one: a late answer for old arguments never
	 * overwrites newer data. Never rejects: the outcome is in the state. Resolves to the data, or
	 * `undefined` if the load failed or was superseded.
	 */
	load(...args: ResourceArgs<A>): Promise<T | undefined>;
	/** Loads the last arguments again, ignoring fresh cached data. */
	refresh(): Promise<T | undefined>;
	/** Fetches `args` into the cache without changing the state (hover, next page...). */
	preload(...args: ResourceArgs<A>): Promise<T>;
	/** Stops the running load. The data shown stays. */
	cancel(): void;
	/** Replaces the data (optimistic update); it is also cached for the current arguments. */
	mutate(data: T | ((previous: T | undefined) => T)): void;
	/** Drops cached data for `args`, or all cached data. */
	invalidate(args?: A): void;
	/**
	 * Shows `update` at once, then runs `action` (usually a Lua callback). On success the data
	 * stays, or becomes `commit(result, data)` with the data as it is then (changes made during the
	 * call included); on failure the previous data comes back, or the
	 * resource reloads if something else changed it meanwhile, and the error is rethrown.
	 *
	 * ```ts
	 * await inventory.optimistic(
	 *   (items) => items.filter((item) => item.slot !== slot),
	 *   () => bridge.call('inventory:drop', { slot })
	 * );
	 * ```
	 */
	optimistic<R>(
		update: T | ((previous: T | undefined) => T),
		action: () => Promise<R>,
		options?: { commit?: (result: R, data: T) => T }
	): Promise<R>;
}

interface Flight<T> {
	promise: Promise<T>;
	controller: AbortController;
	users: number;
}

function wait(ms: number, signal: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		if (signal.aborted) return reject(signal.reason);
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', on_abort);
			resolve();
		}, ms);
		const on_abort = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		signal.addEventListener('abort', on_abort, { once: true });
	});
}

/**
 * Async data with loading and error states, cancellation, protection against stale answers,
 * caching with background refresh, deduplication of identical requests, retries and preloading.
 */
export function createResource<T, A = void>(
	fetcher: (args: A, signal: AbortSignal) => Promise<T> | T,
	options: ResourceOptions<T, A> = {}
): Resource<T, A> {
	const key_of = options.key ?? ((args: A) => (args === undefined ? '' : JSON.stringify(args)));
	const cache = options.cache === false ? null : (options.cache ?? createResourceCache<T>());
	const stale_time = options.staleTime ?? 0;
	const retries = options.retry ?? 0;
	const retry_delay = options.retryDelay ?? ((attempt: number) => 250 * 2 ** attempt);
	const keep_previous = options.keepPrevious ?? true;

	const state = create_store<ResourceState<T>>({
		status: options.initial === undefined ? 'idle' : 'success',
		data: options.initial,
		error: undefined,
		loading: false,
		updatedAt: 0
	});
	const flights = new Map<string, Flight<T>>();
	let token = 0;
	let release_current: (() => void) | null = null;
	let has_args = false;
	let last_args: A;

	async function attempt(args: A, signal: AbortSignal): Promise<T> {
		for (let n = 0; ; n++) {
			try {
				return await fetcher(args, signal);
			} catch (error) {
				if (signal.aborted || n >= retries) throw error;
				await wait(typeof retry_delay === 'number' ? retry_delay : retry_delay(n), signal);
			}
		}
	}

	/** Joins the request for `key`, starting it if none runs. */
	function join(key: string, args: A) {
		let flight = flights.get(key);
		if (flight === undefined) {
			const controller = new AbortController();
			const created: Flight<T> = {
				controller,
				users: 0,
				promise: attempt(args, controller.signal).then(
					(value) => {
						if (flights.get(key) === created) flights.delete(key);
						cache?.set(key, value);
						return value;
					},
					(error) => {
						if (flights.get(key) === created) flights.delete(key);
						throw error;
					}
				)
			};
			flight = created;
			flights.set(key, flight);
		}
		const joined = flight;
		joined.users++;
		let released = false;
		return {
			promise: joined.promise,
			release() {
				if (released) return;
				released = true;
				if (--joined.users > 0) return;
				if (flights.get(key) === joined) flights.delete(key);
				joined.controller.abort(new DOMException('Superseded', 'AbortError'));
			}
		};
	}

	function start(args: A, force: boolean): Promise<T | undefined> {
		has_args = true;
		last_args = args;
		const key = key_of(args);
		const my = ++token;
		// Released after joining the new request, so loading the same arguments again reuses it.
		const release_previous = release_current;
		release_current = null;

		const previous = state.current;
		const cached = cache?.get(key);
		if (!force && cached !== undefined && stale_time > 0 && Date.now() - cached.time < stale_time) {
			release_previous?.();
			state.set({
				status: 'success',
				data: cached.value,
				error: undefined,
				loading: false,
				updatedAt: cached.time
			});
			return Promise.resolve(cached.value);
		}

		state.set({
			status: cached !== undefined ? 'success' : 'loading',
			data: cached !== undefined ? cached.value : keep_previous ? previous.data : undefined,
			error: undefined,
			loading: true,
			updatedAt: cached !== undefined ? cached.time : keep_previous ? previous.updatedAt : 0
		});

		const request = join(key, args);
		release_current = request.release;
		release_previous?.();
		return request.promise.then(
			(value) => {
				if (my !== token) return undefined;
				release_current = null;
				state.set({
					status: 'success',
					data: value,
					error: undefined,
					loading: false,
					updatedAt: Date.now()
				});
				return value;
			},
			(error) => {
				if (my !== token) return undefined;
				release_current = null;
				const now = state.current;
				state.set({
					status: 'error',
					data: now.data,
					error,
					loading: false,
					updatedAt: now.updatedAt
				});
				return undefined;
			}
		);
	}

	const resource: Resource<T, A> = {
		subscribe: state.subscribe,
		get current() {
			return state.current;
		},
		load: (...args) => start(args[0] as A, false),
		refresh: () => start(last_args, true),
		preload(...rest) {
			const args = rest[0] as A;
			const key = key_of(args);
			const cached = cache?.get(key);
			if (cached !== undefined && Date.now() - cached.time < stale_time) {
				return Promise.resolve(cached.value);
			}
			return join(key, args).promise;
		},
		cancel() {
			token++;
			release_current?.();
			release_current = null;
			const now = state.current;
			if (now.loading) state.set({ ...now, status: 'idle', loading: false });
		},
		mutate(data) {
			const now = state.current;
			const value =
				typeof data === 'function' ? (data as (previous: T | undefined) => T)(now.data) : data;
			if (has_args) cache?.set(key_of(last_args), value);
			state.set({ ...now, status: 'success', data: value, error: undefined });
		},
		invalidate(args) {
			if (args === undefined) cache?.clear();
			else cache?.delete(key_of(args));
		},
		async optimistic<R>(
			update: T | ((previous: T | undefined) => T),
			action: () => Promise<R>,
			optimistic_options: { commit?: (result: R, data: T) => T } = {}
		): Promise<R> {
			const before = state.current;
			resource.mutate(update);
			const shown = state.current.data as T;
			let result: R;
			try {
				result = await action();
			} catch (error) {
				if (state.current.data === shown) {
					if (has_args) {
						if (before.data === undefined) cache?.delete(key_of(last_args));
						else cache?.set(key_of(last_args), before.data);
					}
					state.set({ ...state.current, ...before, loading: state.current.loading });
				} else if (has_args) {
					void start(last_args, true);
				}
				throw error;
			}
			const commit = optimistic_options.commit;
			// Applied to the data as it is now: other changes made meanwhile (a message received during
			// the call...) are kept.
			if (commit) resource.mutate((data) => commit(result, data as T));
			return result;
		}
	};
	return resource;
}

/**
 * A resource answered by a Lua NUI callback through the bridge: typed by the bridge contract,
 * cancelled requests are aborted on the page side.
 *
 * ```ts
 * const player = nuiResource(bridge, 'player:get', { staleTime: 5000 });
 * player.load({ id: 3 });
 * ```
 */
export function nuiResource<C extends BridgeContract, K extends CallbackName<C>>(
	bridge: Bridge<C>,
	name: K,
	options: ResourceOptions<CallbackResponse<C, K>, CallbackRequest<C, K>> = {}
): Resource<CallbackResponse<C, K>, CallbackRequest<C, K>> {
	return createResource((args, signal) => bridge.call(name, args, { signal }), options);
}
