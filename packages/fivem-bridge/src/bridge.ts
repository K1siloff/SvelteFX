import { getResourceName, isNui } from './env.js';
import {
	NuiAbortError,
	NuiCallbackError,
	NuiError,
	NuiTimeoutError,
	NuiValidationError
} from './errors.js';
import { Inspector, now } from './inspector.js';
import { create_frame_scheduler } from './scheduler.js';
import { apply_diff, key_reader, reconcile, set_path, type ReconcileOptions } from './reconcile.js';
import { create_store, type BasicStore, type Readable } from './store.js';
import { run_validator, type ValidationResult, type Validator } from './validate.js';

/** Version of the wire format shared with `sveltefx.lua`. */
export const PROTOCOL = 1;

/** Reserved names used by the Lua helper. */
export const RESERVED = {
	ready: 'sfx:ready',
	close: 'sfx:close',
	visible: 'sfx:visible',
	error: 'sfx:error'
} as const;

/**
 * Describes everything a resource exchanges between Lua and its NUI page.
 *
 * ```ts
 * interface Inventory extends BridgeContract {
 *   events: { 'inventory:update': { items: Item[] } };
 *   callbacks: { 'inventory:use': { request: { slot: number }; response: { used: boolean } } };
 * }
 * ```
 */
export interface BridgeContract {
	/** Lua -> NUI messages (`SvelteFX.send` / `SendNUIMessage`). */
	events?: Record<string, unknown>;
	/** NUI -> Lua callbacks (`SvelteFX.register` / `RegisterNUICallback`). */
	callbacks?: Record<string, { request: unknown; response: unknown }>;
}

type AnyEvents = Record<string, unknown>;
type AnyCallbacks = Record<string, { request: unknown; response: unknown }>;

export type EventsOf<C extends BridgeContract> = C['events'] extends AnyEvents
	? C['events'] & { [RESERVED.visible]: boolean }
	: AnyEvents;
export type CallbacksOf<C extends BridgeContract> = C['callbacks'] extends AnyCallbacks
	? C['callbacks']
	: AnyCallbacks;

export type EventName<C extends BridgeContract> = keyof EventsOf<C> & string;
export type CallbackName<C extends BridgeContract> = keyof CallbacksOf<C> & string;
export type EventPayload<C extends BridgeContract, K extends EventName<C>> = EventsOf<C>[K];
export type CallbackRequest<
	C extends BridgeContract,
	K extends CallbackName<C>
> = CallbacksOf<C>[K]['request'];
export type CallbackResponse<
	C extends BridgeContract,
	K extends CallbackName<C>
> = CallbacksOf<C>[K]['response'];

export interface ErrorContext {
	/**
	 * `'lifecycle'`: a likely mistake, reported once per name: too many handlers for one message
	 * (see `maxListeners`), or a handler added after `dispose()`.
	 * `'page'`: an uncaught error or unhandled rejection, forwarded by `forwardErrors(bridge)`.
	 * `'component'`: reported by the page with `reportError()` (e.g. `ErrorBoundary` of the kit).
	 */
	kind: 'event-handler' | 'validation' | 'call' | 'ready' | 'lifecycle' | 'page' | 'component';
	name: string;
}

export interface BridgeOptions<C extends BridgeContract> {
	/** Resource name used in callback URLs. Defaults to `GetParentResourceName()`. */
	resource?: string;
	/** Default callback timeout in ms. Default `10000`. `0` disables it. */
	timeout?: number;
	/** Key holding the event name in plain (non-SvelteFX) messages. Default `'action'`. */
	messageKey?: string;
	/** Key holding the payload in plain messages. Default `'data'`; when absent the whole message is the payload. */
	dataKey?: string;
	/** Runtime validation. TypeScript types alone do not check what Lua actually sends. */
	validators?: {
		events?: { [K in EventName<C>]?: Validator<EventPayload<C, K>> };
		responses?: { [K in CallbackName<C>]?: Validator<CallbackResponse<C, K>> };
	};
	/** Records traffic in `bridge.inspector`. Keep it off in production. */
	inspect?: boolean | { limit?: number };
	/**
	 * Handlers for one message name above which a leak is reported (`kind: 'lifecycle'`): usually
	 * a component that calls `on()` when it mounts and never removes the handler. Default `100`,
	 * `0` turns the check off.
	 */
	maxListeners?: number;
	/** Receives errors that cannot be thrown to a caller (handlers, invalid events). Default: `console.error`. */
	onError?: (error: unknown, context: ErrorContext) => void;
	/**
	 * Outside FiveM, answer `call()` with `bridge.mock` handlers instead of HTTP.
	 * Default: `true` when not running in NUI.
	 */
	useMocks?: boolean;
	/** Where `message` events are listened to. Default `window`. */
	target?: EventTarget;
	/** `fetch` implementation. Default `globalThis.fetch`. */
	fetch?: typeof fetch;
}

export interface OnOptions {
	/**
	 * `'none'` (default): the handler runs for every message.
	 * `'frame'`: the handler runs at most once per frame, with the last payload of that frame.
	 * Use it to write a HUD value straight into `$state` without a store.
	 */
	coalesce?: 'frame' | 'none';
	/** Removes the handler when aborted. */
	signal?: AbortSignal;
}

export interface CallOptions {
	/** Overrides the bridge timeout for this call. `0` disables it. */
	timeout?: number;
	signal?: AbortSignal;
}

export interface StoreOptions<T> {
	/**
	 * `'replace'` (default): every message replaces the value.
	 * `'merge'`: object payloads are shallow-merged into the current value, so Lua can send only what changed.
	 */
	mode?: 'replace' | 'merge';
	/**
	 * `'frame'` (default): messages received during a frame are combined and applied once,
	 * so 60 messages per second from Lua cause at most one UI update per frame.
	 * `'none'`: every message is applied immediately.
	 */
	coalesce?: 'frame' | 'none';
	/** Skip updates when the new value is equal to the current one. */
	equals?: (a: T, b: T) => boolean;
}

export interface NuiStore<T> extends Readable<T> {
	readonly current: T;
	/** Local update (does not notify Lua). */
	set(value: T): void;
	update(updater: (value: T) => T): void;
	/** Applies any coalesced message now. */
	flush(): void;
	/** Stops listening to Lua. Called automatically by `bridge.dispose()`. */
	dispose(): void;
}

export interface SyncOptions extends ReconcileOptions {
	/**
	 * `'none'` (default): every payload is applied when it arrives.
	 * `'frame'`: payloads and `handle.patch` calls are applied once per frame, in order: the
	 * last payload of the frame, then the patches made after it. Svelte then updates the page
	 * once per frame instead of once per message. Do not write to the target from other code.
	 */
	coalesce?: 'frame' | 'none';
	/**
	 * Declares that the target is only changed through this sync (payloads and `handle.patch`).
	 * The bridge then compares each payload with the previous one, both plain JSON, and touches
	 * the `$state` target only where they differ: much faster for large states resent often.
	 * Writing to the target directly while `owned` is on makes later payloads miss changes.
	 */
	owned?: boolean;
}

export interface SyncHandle {
	/** Stops listening. Called automatically by `bridge.dispose()`. */
	stop(): void;
	/**
	 * Changes one value of the target (`patch([slot, 'count'], 3)`), keeping the sync's record
	 * of the state exact. Use it instead of writing to the target when `owned` is on.
	 * With `coalesce: 'frame'` the patch waits for the frame like payloads do; an invalid path is
	 * then reported to `onError` instead of throwing.
	 */
	patch(path: readonly PropertyKey[], value: unknown): void;
	/** Applies what is waiting for the frame now (with `coalesce: 'frame'`). */
	flush(): void;
	/** Forgets the previous payload: the next one is reconciled against the target itself. */
	resync(): void;
}

export interface VisibilityOptions {
	/** Keys that ask Lua to close the UI. Default `['Escape']`. Use `[]` to disable. */
	closeKeys?: string[];
	/** Initial value. Default `false`. */
	initial?: boolean;
}

export interface Visibility extends Readable<boolean> {
	readonly current: boolean;
	/** Hides the UI locally and tells Lua (`sfx:close`), which releases the NUI focus. */
	close(): Promise<void>;
	dispose(): void;
}

type Handler = (data: any, name: string) => void;
type MockHandler = (payload: any) => unknown;

/** Returned by `createBridge`. `dispose()` stops every listener, store and sync it created. */
export interface Bridge<C extends BridgeContract = BridgeContract> {
	readonly resource: string;
	readonly inNui: boolean;
	readonly disposed: boolean;
	readonly inspector: Inspector | null;

	/**
	 * Listens to a Lua -> NUI message. Returns the unsubscribe function.
	 *
	 * ```svelte
	 * let health = $state(100);
	 * bridge.on('hud:health', (value) => (health = value), { coalesce: 'frame' });
	 * ```
	 */
	on<K extends EventName<C>>(
		name: K,
		handler: (data: EventPayload<C, K>) => void,
		options?: OnOptions
	): () => void;
	/** Listens to every message. */
	onAny(handler: (name: string, data: unknown) => void): () => void;
	/** Resolves with the next payload of `name`; rejects with `NuiAbortError` on abort or `dispose()`. */
	once<K extends EventName<C>>(
		name: K,
		options?: { signal?: AbortSignal }
	): Promise<EventPayload<C, K>>;

	/** Calls a Lua NUI callback and resolves with its response. */
	call<K extends CallbackName<C>>(
		name: K,
		payload?: CallbackRequest<C, K>,
		options?: CallOptions
	): Promise<CallbackResponse<C, K>>;

	/** Reactive value kept in sync with a Lua message. */
	store<K extends EventName<C>>(
		name: K,
		initial: EventPayload<C, K>,
		options?: StoreOptions<EventPayload<C, K>>
	): NuiStore<EventPayload<C, K>>;

	/**
	 * Keeps a `$state` object or array equal to the payload of `name`, writing only what changed
	 * (see `reconcile`). Use it when Lua resends a whole state. Returns the stop function.
	 *
	 * ```svelte
	 * const items = $state([]);
	 * const inventory = bridge.sync('inventory:set', items, { key: 'slot', owned: true });
	 * bridge.on('inventory:slot', ({ slot, count }) => inventory.patch([slot, 'count'], count));
	 * ```
	 */
	sync<K extends EventName<C>>(
		name: K,
		target: EventPayload<C, K>,
		options?: SyncOptions
	): SyncHandle;

	/** Visibility state driven by `SvelteFX.setVisible` in Lua, with close-on-Escape. */
	visibility(options?: VisibilityOptions): Visibility;

	/**
	 * Tells `sveltefx.lua` that the page is ready. Lua holds every message sent before this,
	 * so nothing sent during page load is lost. Call it once the app is mounted.
	 */
	ready(): Promise<void>;

	/** Development helpers, used instead of Lua outside FiveM. */
	readonly mock: {
		/** Answers `call(name)` outside FiveM. */
		callback<K extends CallbackName<C>>(
			name: K,
			handler: (
				payload: CallbackRequest<C, K>
			) => CallbackResponse<C, K> | Promise<CallbackResponse<C, K>>
		): () => void;
		/** Delivers a message as if Lua had sent it. */
		emit<K extends EventName<C>>(name: K, data: EventPayload<C, K>): void;
	};

	/**
	 * Applies now every update waiting for the next frame (stores, `sync`, `on` with
	 * `coalesce: 'frame'`). Useful in tests and right before reading the DOM.
	 */
	flush(): void;

	/**
	 * Reports an error the way the bridge reports its own: to `onError` and the `onReport`
	 * listeners. For errors the page catches itself (`ErrorBoundary` of the kit). The context
	 * defaults to `{ kind: 'component', name: '' }`.
	 */
	reportError(error: unknown, context?: Partial<ErrorContext>): void;

	/**
	 * Calls `listener` with every error the bridge reports, after `onError`: what `forwardErrors`
	 * uses to send them to Lua. Returns a function that removes it.
	 */
	onReport(listener: (error: unknown, context: ErrorContext) => void): () => void;

	/**
	 * Runs `fn` when the bridge is disposed, to release what was set up for it. Runs at once if it
	 * already is. Returns a function that removes it.
	 */
	onDispose(fn: () => void): () => void;

	/** Removes listeners, aborts pending calls and stops every store. */
	dispose(): void;
}

function is_plain_object(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object') return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function default_on_error(error: unknown, context: ErrorContext) {
	// eslint-disable-next-line no-console -- the documented default reporter
	console.error(`[sveltefx] ${context.kind} "${context.name}":`, error);
}

/**
 * Creates the bridge between the page and the resource's Lua scripts: messages from
 * `SvelteFX.send` (`on`, `store`, `sync`), callbacks answered by `SvelteFX.register` (`call`), UI
 * visibility and focus (`visibility`). Pass a contract type to type every name and payload. Outside
 * FiveM (`vite dev`) calls are answered by the mocks of `mock()`.
 */
export function createBridge<C extends BridgeContract = BridgeContract>(
	options: BridgeOptions<C> = {}
): Bridge<C> {
	const in_nui = isNui();
	const resource = options.resource ?? getResourceName();
	const default_timeout = options.timeout ?? 10_000;
	const message_key = options.messageKey ?? 'action';
	const data_key = options.dataKey ?? 'data';
	const on_error = options.onError ?? default_on_error;
	const use_mocks = options.useMocks ?? !in_nui;
	const target: EventTarget | undefined =
		options.target ?? (typeof window !== 'undefined' ? window : undefined);
	const do_fetch =
		options.fetch ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
	const event_validators = Object.assign(Object.create(null), options.validators?.events) as Record<
		string,
		Validator<unknown> | undefined
	>;
	const response_validators = Object.assign(
		Object.create(null),
		options.validators?.responses
	) as Record<string, Validator<unknown> | undefined>;

	const inspector = options.inspect
		? new Inspector(typeof options.inspect === 'object' ? options.inspect.limit : undefined)
		: null;

	// Handler lists are replaced, never mutated, on (un)subscribe: delivering a message
	// iterates the current list without copying it. Like DOM listeners, a handler removed
	// while a message is being delivered is not called for it (`active` turns false).
	type Entry<F> = { fn: F; active: boolean };
	const handlers = new Map<string, ReadonlyArray<Entry<Handler>>>();
	let any_handlers: ReadonlyArray<Entry<(name: string, data: unknown) => void>> = [];
	const last_seq = new Map<string, number>();
	const mocks = new Map<string, MockHandler>();
	const pending = new Set<(error: NuiError) => void>();
	const disposers = new Set<() => void>();
	const scheduler = create_frame_scheduler();
	let disposed = false;

	const report_listeners = new Set<(error: unknown, context: ErrorContext) => void>();

	function report(error: unknown, context: ErrorContext) {
		try {
			on_error(error, context);
		} catch {
			// an error reporter must never break message delivery
		}
		for (const listener of Array.from(report_listeners)) {
			try {
				listener(error, context);
			} catch {
				// same
			}
		}
	}

	function emit_to_handlers(name: string, data: unknown) {
		const list = handlers.get(name);
		if (list !== undefined) {
			for (let i = 0; i < list.length; i++) {
				const entry = list[i];
				if (!entry.active) continue;
				try {
					entry.fn(data, name);
				} catch (error) {
					report(error, { kind: 'event-handler', name });
				}
			}
		}
		const any = any_handlers;
		for (let i = 0; i < any.length; i++) {
			const entry = any[i];
			if (!entry.active) continue;
			try {
				entry.fn(name, data);
			} catch (error) {
				report(error, { kind: 'event-handler', name });
			}
		}
	}

	function accept(name: string, result: ValidationResult<unknown>, seq: number | undefined) {
		if (disposed) return;
		if (!result.ok) {
			inspector?.record({
				kind: 'invalid',
				name,
				payload: undefined,
				seq,
				error: result.issues.join('; ')
			});
			report(new NuiValidationError(name, 'event', result.issues), { kind: 'validation', name });
			return;
		}
		inspector?.record({ kind: 'event', name, payload: result.value, seq });
		emit_to_handlers(name, result.value);
	}

	function deliver(name: string, data: unknown, seq: number | undefined) {
		if (disposed) return;

		// Stale or duplicated message: Lua numbers each message per event name.
		if (typeof seq === 'number') {
			const last = last_seq.get(name);
			if (last !== undefined && seq <= last) {
				inspector?.record({ kind: 'dropped', name, payload: data, seq });
				return;
			}
			last_seq.set(name, seq);
		}

		const validator = event_validators[name];
		if (validator === undefined) {
			inspector?.record({ kind: 'event', name, payload: data, seq });
			emit_to_handlers(name, data);
			return;
		}

		const result = run_validator(validator, data);
		if (result instanceof Promise) {
			result.then(
				(r) => accept(name, r, seq),
				(error) => report(error, { kind: 'validation', name })
			);
		} else {
			accept(name, result, seq);
		}
	}

	function dispatch(raw: unknown) {
		if (raw === null || typeof raw !== 'object') return;
		const message = raw as Record<string, unknown>;

		if (message.__sfx === PROTOCOL) {
			if (Array.isArray(message.batch)) {
				for (const item of message.batch as Array<Record<string, unknown>>) {
					if (item && typeof item.action === 'string') {
						deliver(item.action, item.data, item.seq as number | undefined);
					}
				}
			} else if (typeof message.action === 'string') {
				deliver(message.action, message.data, message.seq as number | undefined);
			}
			return;
		}

		const name = message[message_key];
		if (typeof name === 'string') {
			deliver(name, data_key in message ? message[data_key] : message, undefined);
		}
	}

	// Outside FiveM nothing answers the reserved callbacks: answer them like sveltefx.lua would.
	if (use_mocks) mocks.set(RESERVED.close, () => null);

	const listener = (event: Event) => dispatch((event as MessageEvent).data);
	target?.addEventListener('message', listener);

	const max_listeners = options.maxListeners ?? 100;
	const reported_lifecycle = new Set<string>();
	function report_lifecycle(name: string, message: string) {
		if (reported_lifecycle.has(name)) return;
		reported_lifecycle.add(name);
		report(new NuiError(message, name), { kind: 'lifecycle', name });
	}

	function on(name: string, handler: Handler) {
		const entry: Entry<Handler> = { fn: handler, active: true };
		if (disposed) {
			report_lifecycle(
				name,
				`handler added for "${name}" after dispose(): it will never be called`
			);
		}
		const list = [...(handlers.get(name) ?? []), entry];
		handlers.set(name, list);
		if (max_listeners > 0 && list.length > max_listeners) {
			report_lifecycle(
				name,
				`${list.length} handlers for "${name}": a component probably adds one each time it ` +
					`mounts without removing it. Call the function on() returns when it is destroyed ` +
					`(return it from $effect or onMount), or pass { signal }.`
			);
		}
		return () => {
			if (!entry.active) return;
			entry.active = false;
			const list = handlers.get(name);
			if (list === undefined) return;
			const next = list.filter((e) => e !== entry);
			if (next.length === 0) handlers.delete(name);
			else handlers.set(name, next);
		};
	}

	function listen(name: string, handler: Handler, listen_options: OnOptions = {}) {
		const signal = listen_options.signal;
		if (signal?.aborted) return () => {};
		let off: () => void;
		if (listen_options.coalesce === 'frame') {
			let has_pending = false;
			let pending_value: unknown;
			const flush = () => {
				if (!has_pending) return;
				has_pending = false;
				const value = pending_value;
				pending_value = undefined;
				try {
					handler(value, name);
				} catch (error) {
					report(error, { kind: 'event-handler', name });
				}
			};
			const off_handler = on(name, (data) => {
				pending_value = data;
				if (has_pending) return;
				has_pending = true;
				scheduler.schedule(flush);
			});
			off = () => {
				off_handler();
				scheduler.cancel(flush);
				has_pending = false;
				pending_value = undefined;
			};
		} else {
			off = on(name, handler);
		}
		if (signal === undefined) return off;
		const on_abort = () => off();
		signal.addEventListener('abort', on_abort, { once: true });
		return () => {
			signal.removeEventListener('abort', on_abort);
			off();
		};
	}

	function unwrap(name: string, body: unknown): unknown {
		if (body !== null && typeof body === 'object' && (body as any).__sfx === PROTOCOL) {
			const envelope = body as { ok?: boolean; data?: unknown; error?: unknown };
			if (envelope.ok === false) {
				throw new NuiCallbackError(name, String(envelope.error ?? 'unknown Lua error'));
			}
			return envelope.data;
		}
		return body;
	}

	async function check_response(name: string, value: unknown) {
		const validator = response_validators[name];
		if (!validator) return value;
		const result = await run_validator(validator, value);
		if (!result.ok) throw new NuiValidationError(name, 'response', result.issues);
		return result.value;
	}

	async function call(name: string, payload?: unknown, call_options: CallOptions = {}) {
		if (disposed) throw new NuiAbortError(name, 'bridge disposed');
		if (call_options.signal?.aborted) throw new NuiAbortError(name, call_options.signal.reason);

		const started = now();
		inspector?.record({ kind: 'call', name, payload });

		const timeout = call_options.timeout ?? default_timeout;
		const controller = new AbortController();

		let timer: ReturnType<typeof setTimeout> | undefined;
		let reject_abort!: (error: unknown) => void;
		const aborted = new Promise<never>((_, reject) => (reject_abort = reject));
		aborted.catch(() => {});

		const abort = (error: NuiError) => {
			if (controller.signal.aborted) return;
			if (timer !== undefined) clearTimeout(timer);
			controller.abort(error);
			reject_abort(error);
		};

		pending.add(abort);

		const on_signal = () => abort(new NuiAbortError(name, call_options.signal?.reason));
		call_options.signal?.addEventListener('abort', on_signal, { once: true });
		if (timeout > 0) timer = setTimeout(() => abort(new NuiTimeoutError(name, timeout)), timeout);

		const work = async (): Promise<unknown> => {
			if (use_mocks) {
				const mock = mocks.get(name);
				if (!mock) {
					throw new NuiCallbackError(
						name,
						'no mock registered (outside FiveM, register one with bridge.mock.callback)'
					);
				}
				return mock(payload);
			}

			if (!do_fetch) throw new NuiCallbackError(name, 'fetch is not available');

			let response: Response;
			try {
				response = await do_fetch(`https://${resource}/${name}`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json; charset=UTF-8' },
					body: JSON.stringify(payload ?? {}),
					signal: controller.signal
				});
			} catch (error) {
				if (controller.signal.aborted) throw controller.signal.reason;
				throw new NuiCallbackError(name, 'request failed', { cause: error });
			}

			if (!response.ok) {
				// what FiveM answers for a name no client script of the resource registered
				const hint =
					response.status === 404
						? ` (is it registered in ${resource} with SvelteFX.register or RegisterNUICallback?)`
						: '';
				throw new NuiCallbackError(name, `HTTP ${response.status}${hint}`);
			}

			const text = await response.text();
			if (text === '') return undefined;
			try {
				return JSON.parse(text);
			} catch (error) {
				throw new NuiCallbackError(name, 'response is not valid JSON', { cause: error });
			}
		};

		try {
			const body = await Promise.race([work(), aborted]);
			const value = await check_response(name, unwrap(name, body));
			inspector?.record({ kind: 'response', name, payload: value, duration: now() - started });
			return value;
		} catch (error) {
			inspector?.record({
				kind: 'error',
				name,
				payload: undefined,
				duration: now() - started,
				error: error instanceof Error ? error.message : String(error)
			});
			throw error;
		} finally {
			if (timer !== undefined) clearTimeout(timer);
			call_options.signal?.removeEventListener('abort', on_signal);
			pending.delete(abort);
		}
	}

	function store<T>(name: string, initial: T, store_options: StoreOptions<T> = {}): NuiStore<T> {
		const mode = store_options.mode ?? 'replace';
		const coalesce = store_options.coalesce ?? 'frame';
		const inner: BasicStore<T> = create_store(initial);
		let has_pending = false;
		let pending_value: unknown;

		const combine = (base: unknown, incoming: unknown) =>
			mode === 'merge' && is_plain_object(base) && is_plain_object(incoming)
				? { ...base, ...incoming }
				: incoming;

		const apply = (incoming: unknown) => {
			const next = combine(inner.get(), incoming) as T;
			if (store_options.equals?.(inner.get(), next)) return;
			inner.set(next);
		};

		const flush = () => {
			if (!has_pending) return;
			has_pending = false;
			const value = pending_value;
			pending_value = undefined;
			apply(value);
		};

		const off = on(name, (data) => {
			if (coalesce === 'none') return apply(data);
			pending_value = has_pending ? combine(pending_value, data) : data;
			has_pending = true;
			scheduler.schedule(flush);
		});

		let stopped = false;
		const dispose = () => {
			if (stopped) return;
			stopped = true;
			off();
			scheduler.cancel(flush);
			has_pending = false;
			disposers.delete(dispose);
		};
		disposers.add(dispose);

		return {
			subscribe: inner.subscribe,
			get current() {
				return inner.get();
			},
			set: inner.set,
			update: inner.update,
			flush() {
				scheduler.cancel(flush);
				flush();
			},
			dispose
		};
	}

	function sync(name: string, target: unknown, sync_options: SyncOptions = {}): SyncHandle {
		const coalesce = sync_options.coalesce ?? 'none';
		const owned = sync_options.owned ?? false;
		const read_key = key_reader(sync_options.key);
		let has_pending = false;
		let pending_value: unknown;
		let has_previous = false;
		let previous: unknown;
		// Patches waiting for the frame, in call order. A payload empties the list: it is the whole
		// newer state, so patches made before it are already part of it or overwritten by it.
		let patches: Array<[readonly PropertyKey[], unknown]> = [];

		const apply = (data: unknown) => {
			if (owned && has_previous && apply_diff(target, previous, data, read_key)) {
				previous = data;
				return;
			}
			if (reconcile(target, data, sync_options) !== target) {
				report(
					new TypeError('sync() target and payload must both be arrays or both plain objects'),
					{
						kind: 'event-handler',
						name
					}
				);
				return;
			}
			if (owned) {
				previous = data;
				has_previous = true;
			}
		};
		const apply_patch = (path: readonly PropertyKey[], value: unknown) => {
			set_path(target, path, value);
			if (has_previous) {
				set_path(
					previous,
					path,
					value !== null && typeof value === 'object' ? structuredClone(value) : value
				);
			}
		};
		const flush = () => {
			if (has_pending) {
				has_pending = false;
				const value = pending_value;
				pending_value = undefined;
				apply(value);
			}
			if (patches.length === 0) return;
			const list = patches;
			patches = [];
			for (const [path, value] of list) {
				try {
					apply_patch(path, value);
				} catch (error) {
					report(error, { kind: 'event-handler', name });
				}
			}
		};

		const off = on(name, (data) => {
			if (coalesce === 'none') return apply(data);
			pending_value = data;
			has_pending = true;
			patches.length = 0;
			scheduler.schedule(flush);
		});

		let stopped = false;
		const stop = () => {
			if (stopped) return;
			stopped = true;
			off();
			scheduler.cancel(flush);
			has_pending = false;
			pending_value = undefined;
			patches = [];
			disposers.delete(stop);
		};
		disposers.add(stop);

		return {
			stop,
			patch(path, value) {
				if (coalesce === 'frame') {
					patches.push([path, value]);
					scheduler.schedule(flush);
					return;
				}
				apply_patch(path, value);
			},
			flush() {
				scheduler.cancel(flush);
				flush();
			},
			resync() {
				has_previous = false;
				previous = undefined;
			}
		};
	}

	function visibility(visibility_options: VisibilityOptions = {}): Visibility {
		const close_keys = visibility_options.closeKeys ?? ['Escape'];
		const state = store<boolean>(RESERVED.visible, visibility_options.initial ?? false, {
			coalesce: 'none'
		});

		const close = async () => {
			if (!state.current) return;
			state.set(false);
			try {
				await call(RESERVED.close);
			} catch (error) {
				report(error, { kind: 'call', name: RESERVED.close });
			}
		};

		const on_key = (event: Event) => {
			// A component that handled the key itself (a dialog closing on Escape) marks it handled.
			if (event.defaultPrevented) return;
			const key = (event as KeyboardEvent).key;
			if (state.current && close_keys.includes(key)) void close();
		};

		const keys_target = typeof window !== 'undefined' && close_keys.length > 0 ? window : null;
		keys_target?.addEventListener('keydown', on_key);

		let stopped = false;
		const dispose = () => {
			if (stopped) return;
			stopped = true;
			keys_target?.removeEventListener('keydown', on_key);
			state.dispose();
			disposers.delete(dispose);
		};
		disposers.add(dispose);

		return {
			subscribe: state.subscribe,
			get current() {
				return state.current;
			},
			close,
			dispose
		};
	}

	const bridge: Bridge<C> = {
		resource,
		inNui: in_nui,
		get disposed() {
			return disposed;
		},
		inspector,

		on: listen as Bridge<C>['on'],

		onAny(handler) {
			const entry = { fn: handler, active: true };
			any_handlers = [...any_handlers, entry];
			return () => {
				if (!entry.active) return;
				entry.active = false;
				any_handlers = any_handlers.filter((e) => e !== entry);
			};
		},

		once(name, once_options = {}) {
			return new Promise((resolve, reject) => {
				const signal = once_options.signal;
				if (signal?.aborted) return reject(new NuiAbortError(name, signal.reason));
				if (disposed) return reject(new NuiAbortError(name, 'bridge disposed'));
				const settle = () => {
					off();
					signal?.removeEventListener('abort', on_abort);
					pending.delete(on_dispose);
				};
				const on_abort = () => {
					settle();
					reject(new NuiAbortError(name, signal?.reason));
				};
				// a disposed bridge never delivers the message: do not leave the caller waiting
				const on_dispose = (error: NuiError) => {
					settle();
					reject(error);
				};
				const off = on(name, (data) => {
					settle();
					resolve(data);
				});
				signal?.addEventListener('abort', on_abort, { once: true });
				pending.add(on_dispose);
			});
		},

		call: call as Bridge<C>['call'],
		store: store as Bridge<C>['store'],
		sync: sync as Bridge<C>['sync'],
		visibility,

		async ready() {
			if (use_mocks) return;
			try {
				await call(RESERVED.ready, { protocol: PROTOCOL });
			} catch (error) {
				report(error, { kind: 'ready', name: RESERVED.ready });
			}
		},

		mock: {
			callback(name, handler) {
				mocks.set(name, handler as MockHandler);
				return () => {
					if (mocks.get(name) === handler) mocks.delete(name);
				};
			},
			emit(name, data) {
				deliver(name, data, undefined);
			}
		},

		flush() {
			scheduler.flush();
		},

		reportError(error, context = {}) {
			report(error, { kind: context.kind ?? 'component', name: context.name ?? '' });
		},

		onReport(listener) {
			report_listeners.add(listener);
			return () => {
				report_listeners.delete(listener);
			};
		},

		onDispose(fn) {
			if (disposed) {
				fn();
				return () => {};
			}
			disposers.add(fn);
			return () => {
				disposers.delete(fn);
			};
		},

		dispose() {
			if (disposed) return;
			disposed = true;
			report_listeners.clear();
			target?.removeEventListener('message', listener);
			for (const dispose of Array.from(disposers)) dispose();
			for (const abort of Array.from(pending)) abort(new NuiAbortError('*', 'bridge disposed'));
			pending.clear();
			scheduler.dispose();
			for (const list of handlers.values()) for (const entry of list) entry.active = false;
			for (const entry of any_handlers) entry.active = false;
			handlers.clear();
			any_handlers = [];
			mocks.clear();
		}
	};

	return bridge;
}
