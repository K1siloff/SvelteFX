/** The Svelte store contract: usable with `$store` in components and with `fromStore` from `svelte/store`. */
export interface Readable<T> {
	subscribe(run: (value: T) => void, invalidate?: () => void): () => void;
}

export interface Writable<T> extends Readable<T> {
	set(value: T): void;
	update(updater: (value: T) => T): void;
}

/** Same rule as Svelte's `safe_not_equal`: objects and functions always count as changed. */
export function safe_not_equal(a: unknown, b: unknown): boolean {
	return a != a
		? b == b
		: a !== b || (a !== null && typeof a === 'object') || typeof a === 'function';
}

export interface BasicStore<T> extends Writable<T> {
	get(): T;
	/** Number of active subscribers, used by tests and the inspector. */
	readonly size: number;
}

export function create_store<T>(initial: T): BasicStore<T> {
	let value = initial;
	const subscribers = new Set<(value: T) => void>();

	function set(next: T) {
		if (!safe_not_equal(value, next)) return;
		value = next;
		for (const run of Array.from(subscribers)) run(value);
	}

	return {
		subscribe(run) {
			subscribers.add(run);
			run(value);
			return () => {
				subscribers.delete(run);
			};
		},
		set,
		update(updater) {
			set(updater(value));
		},
		get: () => value,
		get size() {
			return subscribers.size;
		}
	};
}
