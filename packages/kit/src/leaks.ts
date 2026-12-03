// Development-only detection of what a component leaves behind once it is destroyed: listeners on
// window/document, intervals, timeouts and animation frames, and bridge subscriptions. In a NUI
// page, menus are opened and closed for hours: a listener added on every opening and never
// removed runs 200 times per key press by the end of the evening.
import type { Bridge } from '@sveltefx/fivem-bridge';
import { installComponentDevtools, running_instance, type Instance } from './component-devtools.js';
import { create_store, type ReadableValue } from './store.js';

export type LeakKind = 'listener' | 'interval' | 'timeout' | 'frame' | 'bridge';

/** Something a destroyed component left behind. */
export interface Leak {
	readonly component: string;
	readonly file: string | null;
	readonly kind: LeakKind;
	/** What it is: `keydown listener on window`, `setInterval(…, 1000)`, `bridge.on('hud:speed')`... */
	readonly detail: string;
	/**
	 * `still-active`: still registered after the component was destroyed.
	 * `ran-after-destroy`: its callback ran after the component was destroyed.
	 */
	readonly problem: 'still-active' | 'ran-after-destroy';
	/** Where it was created in the component's code: `/src/Inventory.svelte:42`. */
	readonly source: string;
	/** How many times it happened, all instances of the component together. */
	readonly count: number;
	/** `performance.now()` of the last time. */
	readonly time: number;
}

export interface LeakDetectionOptions {
	/** Also watch `on` / `onAny` subscriptions made on these bridges. */
	bridges?: ReadonlyArray<Bridge<any>>;
	/** How often destroyed components are checked, in ms. Default 1000. */
	interval?: number;
	/** `console.warn` the first occurrence of each leak. Default true. */
	warn?: boolean;
}

export interface LeakDetection {
	/** Checks destroyed components now (it is otherwise done every `interval` ms). */
	check(): readonly Leak[];
	/** Restores the patched functions and stops checking. Leaks found so far are kept. */
	stop(): void;
}

interface Tracked {
	owner: Instance;
	/** The callback of a timer or frame: when it schedules itself again, it is the same leak. */
	callback?: unknown;
	kind: LeakKind;
	detail: string;
	/** Where it was created, as the stack gives it (`url:line:column` of the code that runs). */
	at: string;
	reported: boolean;
}

interface ListenerRecord extends Tracked {
	target: EventTarget;
	type: string;
	listener: unknown;
	capture: boolean;
}

type AnyFunction = (...args: never[]) => unknown;

/** `at fn (url:line:col)` (Chromium, Node) or `fn@url:line:col` (Firefox). */
const FRAME = /([^\s()]+):(\d+):(\d+)\)?$/;
/** Code written in a component: `.svelte` files and `.svelte.js` / `.svelte.ts` modules. */
const COMPONENT_CODE = /\.svelte(?:\.[jt]s)?(?:[?#].*)?$/;

function frames(stack: string | undefined): Array<[file: string, at: string]> {
	const result: Array<[string, string]> = [];
	for (const line of (stack ?? '').split('\n')) {
		const frame = FRAME.exec(line.trim());
		if (frame) {
			const file = frame[1].replace(/^[^/\\]*@/, '');
			result.push([file, `${file}:${frame[2]}:${frame[3]}`]);
		}
	}
	return result;
}

/** This module's own file, to skip the frames of the wrappers below when V8's API is missing. */
const SELF = frames(new Error().stack)[0]?.[0];
const capture_stack = (
	Error as { captureStackTrace?: (holder: object, above: AnyFunction) => void }
).captureStackTrace;

const reports = new Map<string, Leak>();
const store = create_store<readonly Leak[]>([]);
let publish_scheduled = false;
let warn = true;
let active: LeakDetection | null = null;

/** Leaks found so far, most recent first (development only). */
export const leakReports: ReadableValue<readonly Leak[]> = {
	subscribe: store.subscribe,
	get current() {
		return store.current;
	}
};

/** Forgets the leaks found so far. */
export function clearLeaks() {
	reports.clear();
	store.set([]);
}

/** Whether `installLeakDetection()` is running. */
export function isLeakDetectionInstalled() {
	return active !== null;
}

/**
 * Where the component's code called `entry` (one of the patched functions), or null when the
 * caller is not component code: a library (the kit's notifications...) manages its own timers.
 */
function component_code(entry: AnyFunction): string | null {
	const holder: { stack?: string } = {};
	// V8 (CEF, Node): the stack starts at the caller of `entry`, even when the kit is bundled
	// into the same file as other libraries.
	if (capture_stack) capture_stack(holder, entry);
	else holder.stack = new Error().stack;
	for (const [file, at] of frames(holder.stack)) {
		if (!capture_stack && file === SELF) continue;
		return COMPONENT_CODE.test(file) ? at : null;
	}
	return null;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Decodes source map `mappings`: per generated line, [column, original line] pairs (0-based). */
function decode_mappings(mappings: string): Array<Array<[number, number]>> {
	const lines: Array<Array<[number, number]>> = [];
	let original_line = 0;
	for (const line of mappings.split(';')) {
		const segments: Array<[number, number]> = [];
		let column = 0;
		for (const segment of line.split(',')) {
			if (!segment) continue;
			const values: number[] = [];
			let value = 0;
			let shift = 0;
			for (const char of segment) {
				const digit = BASE64.indexOf(char);
				value += (digit & 31) << shift;
				if (digit & 32) shift += 5;
				else {
					values.push(value & 1 ? -(value >>> 1) : value >>> 1);
					value = shift = 0;
				}
			}
			column += values[0];
			if (values.length >= 4) {
				original_line += values[2];
				segments.push([column, original_line]);
			}
		}
		lines.push(segments);
	}
	return lines;
}

const source_maps = new Map<string, Promise<Array<Array<[number, number]>> | null>>();

/** The source map of a served module (inline, as Vite serves them, or a `.map` file). */
function source_map(url: string) {
	let map = source_maps.get(url);
	if (!map) {
		map = (async () => {
			// only served code has one: not the file paths of a test runner
			if (!/^[a-z][\w+.-]*:\/\//i.test(url) || typeof fetch !== 'function') return null;
			try {
				const code = await (await fetch(url)).text();
				const reference = /\/\/[#@] sourceMappingURL=(\S+)\s*$/.exec(code)?.[1];
				if (!reference) return null;
				const inline = /^data:application\/json[^,]*;base64,(.*)$/.exec(reference);
				const json = inline ? atob(inline[1]) : await (await fetch(new URL(reference, url))).text();
				return decode_mappings(JSON.parse(json).mappings);
			} catch {
				return null;
			}
		})();
		source_maps.set(url, map);
	}
	return map;
}

/**
 * `/src/Inventory.svelte:42` from a stack location: browsers give the line of the compiled
 * module, its source map gives the line in the component.
 */
async function locate(at: string): Promise<string> {
	const [, url, line, column] = /^(.*):(\d+):(\d+)$/.exec(at) ?? [at, at, '0', '0'];
	const path = url.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, '').replace(/[?#].*$/, '');
	const segments = (await source_map(url))?.[Number(line) - 1];
	let original: number | undefined;
	for (const [start, source_line] of segments ?? []) {
		if (start > Number(column) - 1 && original !== undefined) break;
		original = source_line + 1;
	}
	return `${path}:${original ?? line}`;
}

function publish() {
	store.set(Array.from(reports.values()).sort((a, b) => b.time - a.time));
}

function report(tracked: Tracked, problem: Leak['problem']) {
	tracked.reported = true;
	const { owner, kind, detail, at } = tracked;
	const key = `${owner.name}\n${owner.file}\n${kind}\n${detail}\n${at}\n${problem}`;
	const known = reports.get(key);
	const time = performance.now();
	reports.set(key, {
		component: owner.name,
		file: owner.file,
		kind,
		detail,
		problem,
		source: known?.source ?? at,
		count: (known?.count ?? 0) + 1,
		time
	});
	if (known === undefined) {
		publish();
		void locate(at).then((source) => {
			const leak = reports.get(key);
			if (leak) {
				reports.set(key, { ...leak, source });
				publish();
			}
			if (warn) {
				// eslint-disable-next-line no-console -- a development tool's report
				console.warn(
					problem === 'still-active'
						? `[sveltefx] ${owner.name} was destroyed, but the ${detail} it created at ${source} is still active. Remove it in the cleanup of onMount / $effect.`
						: `[sveltefx] The ${detail} created by ${owner.name} at ${source} ran after the component was destroyed. Cancel it in the cleanup of onMount / $effect.`
				);
			}
		});
	} else if (!publish_scheduled) {
		// a loop that keeps running reports every frame: the list follows at most 4 times a second
		publish_scheduled = true;
		original_set_timeout(() => {
			publish_scheduled = false;
			publish();
		}, 250);
	}
}

const global = globalThis as Record<string, any>;
const original_set_timeout: typeof setTimeout = global.setTimeout;
const original_set_interval: typeof setInterval = global.setInterval;
const original_clear_interval: typeof clearInterval = global.clearInterval;

/**
 * Watches, in development, what components leave behind once destroyed: listeners on `window`,
 * `document`, `<html>` and `<body>`, intervals, timeouts, animation frames, and `on` / `onAny`
 * subscriptions of the given bridges. Only what the component's own code creates (in a `.svelte`
 * file or a `.svelte.js/ts` module, during its setup or an effect) is followed; libraries manage
 * their own timers. Leaks are listed in the DevTools Leaks tab and warned in the console.
 *
 * ```ts
 * if (import.meta.env.DEV) installLeakDetection({ bridges: [bridge] });
 * mount(App, { target });
 * ```
 *
 * Needs a development build of the SvelteFX runtime; code that runs after an `await` in
 * `onMount` is no longer attributed to its component.
 */
export function installLeakDetection(options: LeakDetectionOptions = {}): LeakDetection {
	if (active) return active;
	installComponentDevtools();
	warn = options.warn ?? true;

	const listeners = new Set<ListenerRecord>();
	const intervals = new Map<unknown, Tracked>();
	const pending = new Map<unknown, Tracked>(); // timeouts and frames
	const subscriptions = new Set<Tracked>();
	const restores: Array<() => void> = [];
	let running = true;
	/** The tracked callback running now: what it schedules belongs to the same component. */
	let zone: Tracked | null = null;

	function track(kind: LeakKind, detail: string, entry: AnyFunction, callback?: unknown) {
		// a loop scheduling itself again: the same leak, and no stack to capture every frame
		if (
			zone !== null &&
			callback !== undefined &&
			zone.callback === callback &&
			zone.kind === kind
		) {
			return { ...zone, reported: false };
		}
		const owner = running_instance() ?? zone?.owner;
		if (!owner) return null;
		const at = component_code(entry);
		return at ? ({ owner, kind, detail, at, callback, reported: false } as Tracked) : null;
	}

	/** Reports, unless this detection was stopped (its wrappers may still run). */
	function found(tracked: Tracked, problem: Leak['problem']) {
		if (running) report(tracked, problem);
	}

	function in_zone<A extends unknown[]>(tracked: Tracked, fn: (...args: A) => unknown) {
		return function (this: unknown, ...args: A) {
			const previous = zone;
			zone = tracked;
			try {
				return fn.apply(this, args);
			} finally {
				zone = previous;
			}
		};
	}

	function patch(object: Record<string, any>, name: string, make: (original: any) => unknown) {
		const original = object[name];
		if (typeof original !== 'function') return;
		object[name] = make(original);
		restores.push(() => (object[name] = original));
	}

	const is_global_target = (target: unknown) =>
		target === global.window ||
		(typeof document !== 'undefined' &&
			(target === document || target === document.documentElement || target === document.body));
	const target_name = (target: unknown) =>
		target === global.window
			? 'window'
			: target === document
				? 'document'
				: target === document.body
					? '<body>'
					: '<html>';
	const capture_of = (options: unknown) =>
		typeof options === 'boolean'
			? options
			: !!(options as AddEventListenerOptions | undefined)?.capture;
	const find_listener = (target: unknown, type: string, listener: unknown, capture: boolean) => {
		for (const record of listeners) {
			if (
				record.target === target &&
				record.type === type &&
				record.listener === listener &&
				record.capture === capture
			) {
				return record;
			}
		}
	};

	function patch_listeners(object: Record<string, any>) {
		patch(
			object,
			'addEventListener',
			(original) =>
				function add_event_listener(
					this: EventTarget,
					type: string,
					listener: unknown,
					options?: unknown
				) {
					original.call(this, type, listener, options);
					if (!listener || !is_global_target(this)) return;
					const capture = capture_of(options);
					if (find_listener(this, type, listener, capture)) return;
					const tracked = track(
						'listener',
						`${type} listener on ${target_name(this)}`,
						add_event_listener
					);
					if (!tracked) return;
					const record: ListenerRecord = { ...tracked, target: this, type, listener, capture };
					listeners.add(record);
					const { once, signal } = (
						options && typeof options === 'object' ? options : {}
					) as AddEventListenerOptions;
					const forget = () => listeners.delete(record);
					if (once) original.call(this, type, forget, { once: true, capture });
					signal?.addEventListener('abort', forget, { once: true });
				}
		);
		patch(
			object,
			'removeEventListener',
			(original) =>
				function (this: EventTarget, type: string, listener: unknown, options?: unknown) {
					original.call(this, type, listener, options);
					const record = find_listener(this, type, listener, capture_of(options));
					if (record) listeners.delete(record);
				}
		);
	}
	if (typeof EventTarget !== 'undefined') {
		patch_listeners(EventTarget.prototype as unknown as Record<string, any>);
		// some environments (jsdom in tests) give `window` its own bound copies
		const window = global.window;
		if (window && Object.prototype.hasOwnProperty.call(window, 'addEventListener')) {
			patch_listeners(window);
		}
	}

	patch(
		global,
		'setInterval',
		(original) =>
			function set_interval(callback: unknown, ms?: number, ...args: unknown[]) {
				const tracked =
					typeof callback === 'function'
						? track('interval', `setInterval(…, ${ms ?? 0})`, set_interval, callback)
						: null;
				if (!tracked) return original.call(global, callback, ms, ...args);
				const run = in_zone(tracked, callback as (...a: unknown[]) => unknown);
				const id = original.call(
					global,
					(...a: unknown[]) => {
						if (!tracked.reported && !tracked.owner.alive()) found(tracked, 'still-active');
						run(...a);
					},
					ms,
					...args
				);
				intervals.set(id, tracked);
				return id;
			}
	);
	patch(
		global,
		'clearInterval',
		(original) =>
			function (id: unknown) {
				intervals.delete(id);
				return original.call(global, id);
			}
	);

	/** setTimeout and requestAnimationFrame: a leak when the callback runs after the destroy. */
	function patch_once(
		schedule: string,
		cancel: string,
		kind: LeakKind,
		detail: (ms: unknown) => string
	) {
		patch(
			global,
			schedule,
			(original) =>
				function schedule_callback(callback: unknown, ...rest: unknown[]) {
					const tracked =
						typeof callback === 'function'
							? track(kind, detail(rest[0]), schedule_callback, callback)
							: null;
					if (!tracked) return original.call(global, callback, ...rest);
					const run = in_zone(tracked, callback as (...a: unknown[]) => unknown);
					const id = original.call(
						global,
						(...a: unknown[]) => {
							pending.delete(id);
							if (!tracked.owner.alive()) found(tracked, 'ran-after-destroy');
							run(...a);
						},
						...rest
					);
					pending.set(id, tracked);
					return id;
				}
		);
		patch(
			global,
			cancel,
			(original) =>
				function (id: unknown) {
					pending.delete(id);
					return original.call(global, id);
				}
		);
	}
	patch_once('setTimeout', 'clearTimeout', 'timeout', (ms) => `setTimeout(…, ${ms ?? 0})`);
	patch_once(
		'requestAnimationFrame',
		'cancelAnimationFrame',
		'frame',
		() => 'requestAnimationFrame'
	);

	for (const bridge of options.bridges ?? []) {
		const subscribe = (detail: string, off: () => void, entry: AnyFunction) => {
			const tracked = track('bridge', detail, entry);
			if (!tracked) return off;
			subscriptions.add(tracked);
			return () => {
				subscriptions.delete(tracked);
				off();
			};
		};
		const target = bridge as unknown as Record<string, any>;
		patch(
			target,
			'on',
			(original) =>
				function on(this: unknown, name: string, ...rest: unknown[]) {
					return subscribe(`bridge.on('${name}')`, original.call(this, name, ...rest), on);
				}
		);
		patch(
			target,
			'onAny',
			(original) =>
				function on_any(this: unknown, ...args: unknown[]) {
					return subscribe('bridge.onAny', original.apply(this, args), on_any);
				}
		);
	}

	function check(): readonly Leak[] {
		if (!running) return store.current;
		for (const record of listeners) {
			if (!record.owner.alive()) {
				listeners.delete(record);
				found(record, 'still-active');
			}
		}
		for (const [id, tracked] of intervals) {
			if (tracked.reported) intervals.delete(id);
			else if (!tracked.owner.alive()) {
				intervals.delete(id);
				found(tracked, 'still-active');
			}
		}
		for (const tracked of subscriptions) {
			if (!tracked.owner.alive()) {
				subscriptions.delete(tracked);
				found(tracked, 'still-active');
			}
		}
		publish();
		return store.current;
	}

	// the original setInterval: the check itself is never tracked
	const timer = original_set_interval(check, options.interval ?? 1000);
	restores.push(() => original_clear_interval(timer));

	active = {
		check,
		stop() {
			running = false;
			for (const restore of restores.splice(0).reverse()) restore();
			listeners.clear();
			intervals.clear();
			pending.clear();
			subscriptions.clear();
			active = null;
		}
	};
	return active;
}
