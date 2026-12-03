export interface ReconcileOptions {
	/**
	 * Identifies the items of the top-level array (`'slot'`, `'id'` or a function), so an item
	 * that moved keeps its object instead of being rebuilt. Keys must be unique.
	 * Without it, arrays are matched by index.
	 */
	key?: string | ((item: any) => unknown);
}

type AnyObject = Record<string, unknown>;
type KeyReader = ((item: any) => unknown) | null;

function is_object(value: unknown): value is AnyObject {
	if (value === null || typeof value !== 'object') return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

export function key_reader(key: ReconcileOptions['key']): KeyReader {
	if (key === undefined) return null;
	return typeof key === 'function' ? key : (item: any) => item?.[key];
}

/** Both arrays, or both plain objects. */
function same_kind(a: unknown, b: unknown): boolean {
	return Array.isArray(a) ? Array.isArray(b) : is_object(a) && is_object(b);
}

// ---------------------------------------------------------------- reconcile: target vs source

function patch(target: unknown, source: unknown): boolean {
	if (Array.isArray(target) && Array.isArray(source)) {
		reconcile_array(target, source, null);
		return true;
	}
	if (is_object(target) && is_object(source)) {
		reconcile_object(target, source);
		return true;
	}
	return false;
}

function reconcile_object(target: AnyObject, source: AnyObject) {
	let count = 0;
	for (const key in source) {
		count++;
		const next = source[key];
		const current = target[key];
		if (current === next) continue;
		if (!patch(current, next)) target[key] = next;
	}

	// Every key of `source` is now in `target`. If both have as many keys, nothing must be
	// removed: this avoids enumerating a `$state` proxy, which is slow, in the common case.
	const keys = Reflect.ownKeys(target);
	let own = 0;
	for (const key of keys) if (typeof key === 'string') own++;
	if (own === count) return;
	for (const key of keys) {
		if (typeof key === 'string' && !(key in source)) delete target[key];
	}
}

function reconcile_array(target: unknown[], source: unknown[], read_key: KeyReader) {
	const length = source.length;
	let i = 0;

	// Fast path: items are still in the same order (the usual case), patch them in place.
	const aligned = Math.min(length, target.length);
	for (; i < aligned; i++) {
		const next = source[i];
		const current = target[i];
		if (current === next) continue;
		if (read_key !== null && read_key(current) !== read_key(next)) break;
		if (!patch(current, next)) target[i] = next;
	}

	if (i < length && i < aligned) {
		// Items moved, were inserted or removed: match the rest by key.
		const existing = new Map<unknown, unknown>();
		for (let j = i; j < target.length; j++) existing.set(read_key!(target[j]), target[j]);
		for (; i < length; i++) {
			const next = source[i];
			const current = existing.get(read_key!(next));
			if (current !== undefined && patch(current, next)) {
				if (target[i] !== current) target[i] = current;
			} else if (target[i] !== next) {
				target[i] = next;
			}
		}
	} else {
		for (; i < length; i++) target[i] = source[i];
	}

	if (target.length > length) target.length = length;
}

/**
 * Makes `target` deep-equal to `source` by mutating only what differs, and returns `target`.
 *
 * Meant for `$state` objects and arrays: when Lua resends a whole state (an inventory, a
 * job list...), only the properties that really changed are written, so Svelte updates
 * only the parts of the page that depend on them instead of rebuilding everything.
 *
 * If `target` and `source` are not both arrays or both plain objects, nothing is mutated
 * and `source` is returned: assign it yourself.
 */
export function reconcile<T>(target: T, source: T, options: ReconcileOptions = {}): T {
	if (Array.isArray(target) && Array.isArray(source)) {
		reconcile_array(target, source, key_reader(options.key));
		return target;
	}
	if (is_object(target) && is_object(source)) {
		reconcile_object(target, source);
		return target;
	}
	return source;
}

// ---------------------------------------------------------------- diff: previous payload vs next

/**
 * Applies to `target` the differences between two raw payloads, reading `target` only where
 * something changed. Much cheaper than `reconcile` on `$state` proxies, but only correct if
 * `target` still equals `previous`, which `bridge.sync(..., { owned: true })` guarantees.
 *
 * Returns `false` when the shapes differ (moved or resized keyed arrays, type changes at the
 * root): the caller must then fall back to `reconcile`.
 */
export function apply_diff(
	target: unknown,
	previous: unknown,
	next: unknown,
	read_key: KeyReader
): boolean {
	if (Array.isArray(previous) && Array.isArray(next)) {
		if (!Array.isArray(target)) return false;
		if (read_key !== null) {
			if (previous.length !== next.length) return false;
			for (let i = 0; i < next.length; i++) {
				if (read_key(previous[i]) !== read_key(next[i])) return false;
			}
		}
		diff_array(target, previous, next);
		return true;
	}
	if (is_object(previous) && is_object(next) && is_object(target)) {
		diff_object(target, previous, next);
		return true;
	}
	return false;
}

function diff_value(container: any, key: PropertyKey, a: unknown, b: unknown) {
	if (a === b) return;
	if (same_kind(a, b)) {
		const child = container[key];
		if (Array.isArray(a)) diff_array(child, a as unknown[], b as unknown[]);
		else diff_object(child, a as AnyObject, b as AnyObject);
	} else if (a !== a && b !== b) {
		// NaN
	} else {
		container[key] = b;
	}
}

function diff_object(target: AnyObject, previous: AnyObject, next: AnyObject) {
	for (const key in next) diff_value(target, key, previous[key], next[key]);
	for (const key in previous) {
		if (!(key in next)) delete target[key];
	}
}

function diff_array(target: unknown[], previous: unknown[], next: unknown[]) {
	const shared = Math.min(previous.length, next.length);
	for (let i = 0; i < shared; i++) diff_value(target, i, previous[i], next[i]);
	for (let i = shared; i < next.length; i++) target[i] = next[i];
	if (previous.length > next.length) target.length = next.length;
}

/** Writes `value` at `path` in `root`. */
export function set_path(root: any, path: readonly PropertyKey[], value: unknown) {
	if (path.length === 0) throw new TypeError('patch path must not be empty');
	let node = root;
	for (let i = 0; i < path.length - 1; i++) {
		node = node?.[path[i]];
		if (node === null || typeof node !== 'object') {
			throw new TypeError(`patch path ${path.map(String).join('.')} does not exist`);
		}
	}
	node[path[path.length - 1]] = value;
}
