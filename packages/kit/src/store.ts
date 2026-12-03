import type { Readable, Writable } from '@sveltefx/fivem-bridge';

/** A store whose value can also be read synchronously. */
export interface ReadableValue<T> extends Readable<T> {
	/** The value now. Reading it does not subscribe. */
	readonly current: T;
}

export interface BasicStore<T> extends Writable<T>, ReadableValue<T> {}

/**
 * Minimal Svelte store (`$store`, `fromStore`). Unlike `writable`, it notifies only when the value
 * changes by `equals` (default `Object.is`): kit stores hold immutable values, so a new object is a
 * new value and the same object is not.
 */
export function create_store<T>(
	initial: T,
	equals: (a: T, b: T) => boolean = Object.is
): BasicStore<T> {
	let value = initial;
	const subscribers = new Set<(value: T) => void>();

	function set(next: T) {
		if (equals(value, next)) return;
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
		get current() {
			return value;
		}
	};
}

/**
 * Store that follows `selector(source)` and notifies only when the selected value changes by
 * `equals`. It subscribes to the source only while it has subscribers.
 */
export function select<S, R>(
	source: Readable<S>,
	selector: (value: S) => R,
	equals: (a: R, b: R) => boolean = Object.is
): ReadableValue<R> {
	const subscribers = new Set<(value: R) => void>();
	let stop: (() => void) | null = null;
	let has_value = false;
	let value!: R;

	function read_now(): R {
		let result!: R;
		source.subscribe((v) => (result = selector(v)))();
		return result;
	}

	return {
		subscribe(run) {
			if (stop === null) {
				stop = source.subscribe((v) => {
					const next = selector(v);
					if (has_value && equals(value, next)) return;
					value = next;
					has_value = true;
					for (const fn of Array.from(subscribers)) fn(value);
				});
			}
			subscribers.add(run);
			run(value);
			return () => {
				subscribers.delete(run);
				if (subscribers.size === 0 && stop !== null) {
					stop();
					stop = null;
					has_value = false;
				}
			};
		},
		get current() {
			return stop !== null ? value : read_now();
		}
	};
}
