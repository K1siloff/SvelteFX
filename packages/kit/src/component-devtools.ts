import { create_store, type ReadableValue } from './store.js';

/** A compiled component function, as the runtime hook reports it. */
type ComponentFunction = (...args: never[]) => unknown;

/** A live component instance. */
export interface ComponentNode {
	readonly id: number;
	readonly name: string;
	/** Source file, when the compiler recorded it (development builds). */
	readonly file: string | null;
	readonly children: readonly ComponentNode[];
}

/** Update statistics of one component (all instances together). */
export interface ComponentProfile {
	readonly name: string;
	readonly file: string | null;
	readonly updates: number;
	/** Total time spent in its effects and template updates, in ms. */
	readonly time: number;
	readonly max: number;
}

export interface Profile {
	readonly recording: boolean;
	readonly flushes: number;
	/** Total time spent flushing updates, in ms. */
	readonly flushTime: number;
	readonly maxFlush: number;
	/** The last 120 flushes recorded, oldest first: `performance.now()` and duration in ms. */
	readonly timeline: ReadonlyArray<{ readonly time: number; readonly duration: number }>;
	/** Sorted by total time, slowest first. */
	readonly components: readonly ComponentProfile[];
}

interface Instance {
	id: number;
	name: string;
	file: string | null;
	parent: object | null;
	alive: () => boolean;
}

interface HookComponentInfo {
	context: object;
	parent: object | null;
	fn: ComponentFunction | null;
	name: string;
	file: string | null;
	alive: () => boolean;
}

const instances = new Map<object, Instance>();
const files = new WeakMap<ComponentFunction, string | null>();
const names = new WeakMap<ComponentFunction, string>();
const stats = new Map<
	ComponentFunction | null,
	{
		name: string;
		file: string | null;
		updates: number;
		time: number;
		max: number;
	}
>();
let next_id = 1;
let flushes = 0;
let flush_time = 0;
let max_flush = 0;
let timeline: Array<{ time: number; duration: number }> = [];
const TIMELINE_SIZE = 120;
let recording = false;
let installed = false;
let tree_scheduled = false;
let profile_scheduled = false;

const tree = create_store<readonly ComponentNode[]>([]);
const profile = create_store<Profile>(snapshot_profile());

/** Live component tree (development builds of SvelteFX only). Updated at most once per frame. */
export const componentTree: ReadableValue<readonly ComponentNode[]> = {
	subscribe: tree.subscribe,
	get current() {
		return tree.current;
	}
};

/** Profiler results (development builds of SvelteFX only). */
export const componentProfile: ReadableValue<Profile> = {
	subscribe: profile.subscribe,
	get current() {
		return profile.current;
	}
};

const later = (fn: () => void) =>
	typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16);

function snapshot_profile(): Profile {
	return {
		recording,
		flushes,
		flushTime: flush_time,
		maxFlush: max_flush,
		timeline: timeline.slice(),
		components: Array.from(stats.values())
			.map((entry) => ({ ...entry }))
			.sort((a, b) => b.time - a.time)
	};
}

function schedule_profile() {
	if (profile_scheduled) return;
	profile_scheduled = true;
	later(() => {
		profile_scheduled = false;
		profile.set(snapshot_profile());
	});
}

function build_tree(): readonly ComponentNode[] {
	const nodes = new Map<object, ComponentNode & { children: ComponentNode[] }>();
	for (const [context, instance] of instances) {
		if (!instance.alive()) {
			instances.delete(context);
			continue;
		}
		nodes.set(context, {
			id: instance.id,
			name: instance.name,
			file: instance.file,
			children: []
		});
	}
	const roots: ComponentNode[] = [];
	for (const [context, node] of nodes) {
		const parent = instances.get(context)?.parent;
		const parent_node = parent ? nodes.get(parent) : undefined;
		if (parent_node) parent_node.children.push(node);
		else roots.push(node);
	}
	return roots;
}

/** Rebuilds the tree now (it is otherwise rebuilt on the next frame after a component is created). */
export function refreshComponentTree() {
	tree.set(build_tree());
}

function schedule_tree() {
	if (tree_scheduled) return;
	tree_scheduled = true;
	later(() => {
		tree_scheduled = false;
		refreshComponentTree();
	});
}

/**
 * Connects to the SvelteFX runtime's development hook. Call it before `mount()`, in development
 * only, so the first components are seen:
 *
 * ```ts
 * if (import.meta.env.DEV) installComponentDevtools();
 * mount(App, { target });
 * ```
 *
 * Production builds of the runtime never call the hook: there it does nothing.
 */
export function installComponentDevtools() {
	if (installed) return;
	installed = true;
	(globalThis as Record<string, unknown>).__SVELTEFX_DEVTOOLS__ = {
		get profiling() {
			return recording;
		},
		component(info: HookComponentInfo) {
			// The context `mount()` creates has no component function: its children become roots.
			if (!info.fn) return;
			files.set(info.fn, info.file);
			names.set(info.fn, info.name);
			instances.set(info.context, {
				id: next_id++,
				name: info.name,
				file: info.file,
				parent: info.parent,
				alive: info.alive
			});
			schedule_tree();
		},
		effect(component: ComponentFunction | null, duration: number) {
			let entry = stats.get(component);
			if (entry === undefined) {
				const file = component ? (files.get(component) ?? null) : null;
				entry = {
					name: component ? names.get(component) || component.name || 'Anonymous' : '(root)',
					file,
					updates: 0,
					time: 0,
					max: 0
				};
				stats.set(component, entry);
			}
			entry.updates++;
			entry.time += duration;
			if (duration > entry.max) entry.max = duration;
			schedule_profile();
		},
		flush(duration: number) {
			flushes++;
			flush_time += duration;
			if (duration > max_flush) max_flush = duration;
			timeline.push({ time: performance.now(), duration });
			if (timeline.length > TIMELINE_SIZE) timeline = timeline.slice(-TIMELINE_SIZE);
			schedule_profile();
		}
	};
}

/** Starts or stops recording update times (recording slows updates down a little). */
export function setProfiling(on: boolean) {
	recording = on;
	profile.set(snapshot_profile());
}

export function resetProfile() {
	stats.clear();
	flushes = 0;
	flush_time = 0;
	max_flush = 0;
	timeline = [];
	profile.set(snapshot_profile());
}
