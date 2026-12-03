import type { Readable } from './store.js';

export type InspectorEntryKind =
	| 'event' // Lua -> NUI message delivered
	| 'dropped' // Lua -> NUI message ignored (stale or duplicate sequence number)
	| 'invalid' // payload rejected by a validator
	| 'call' // NUI -> Lua callback started
	| 'response' // callback answered
	| 'error'; // callback failed, timed out or was aborted

export interface InspectorEntry {
	id: number;
	kind: InspectorEntryKind;
	name: string;
	payload: unknown;
	/** `performance.now()` when the entry was recorded. */
	time: number;
	/** Round-trip duration for `response` and `error` entries of calls. */
	duration?: number;
	seq?: number;
	error?: string;
}

/** Ring buffer of bridge traffic. Only created when the bridge is built with `inspect`. */
export class Inspector implements Readable<readonly InspectorEntry[]> {
	readonly limit: number;
	#entries: InspectorEntry[] = [];
	#next_id = 1;
	#subscribers = new Set<(entries: readonly InspectorEntry[]) => void>();

	constructor(limit = 200) {
		this.limit = Math.max(1, limit);
	}

	record(entry: Omit<InspectorEntry, 'id' | 'time'>): InspectorEntry {
		const full: InspectorEntry = { id: this.#next_id++, time: now(), ...entry };
		this.#entries.push(full);
		if (this.#entries.length > this.limit)
			this.#entries.splice(0, this.#entries.length - this.limit);
		this.#emit();
		return full;
	}

	get entries(): readonly InspectorEntry[] {
		return this.#entries;
	}

	clear() {
		this.#entries = [];
		this.#emit();
	}

	subscribe(run: (entries: readonly InspectorEntry[]) => void) {
		this.#subscribers.add(run);
		run(this.#entries);
		return () => {
			this.#subscribers.delete(run);
		};
	}

	#emit() {
		const snapshot = this.#entries.slice();
		for (const run of Array.from(this.#subscribers)) run(snapshot);
	}
}

export function now(): number {
	return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
