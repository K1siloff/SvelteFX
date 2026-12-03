import { create_store, type ReadableValue } from './store.js';

/** What the DevTools panel can show and do with a registered state. */
export interface DevtoolsStateEntry {
	readonly name: string;
	readonly store: ReadableValue<unknown>;
	/** Present when the state keeps a history. */
	readonly history?: ReadableValue<{ past: number; future: number }>;
	undo?(): void;
	redo?(): void;
	restore?(snapshot: unknown): void;
	/** Reports every change with the action that made it (`set`, `patch`, `undo`, `load`...). */
	changes?(listener: (change: StateChange) => void): () => void;
}

/** One change of a registered state. */
export interface StateChange {
	readonly action: string;
	readonly value: unknown;
	/** `performance.now()` when it happened. */
	readonly time: number;
}

const registry = create_store<ReadonlyMap<string, DevtoolsStateEntry>>(new Map());

/** States registered with a `name`, for the DevTools panel. */
export const devtoolsStates: ReadableValue<ReadonlyMap<string, DevtoolsStateEntry>> = {
	subscribe: registry.subscribe,
	get current() {
		return registry.current;
	}
};

/** Shows a store in the DevTools panel. Returns the function that removes it. */
export function registerDevtools(entry: DevtoolsStateEntry): () => void {
	const next = new Map(registry.current);
	next.set(entry.name, entry);
	registry.set(next);
	return () => {
		if (registry.current.get(entry.name) !== entry) return;
		const after = new Map(registry.current);
		after.delete(entry.name);
		registry.set(after);
	};
}
