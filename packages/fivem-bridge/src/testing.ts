import {
	createBridge,
	PROTOCOL,
	type Bridge,
	type BridgeContract,
	type BridgeOptions,
	type CallbackName,
	type CallbackRequest,
	type CallbackResponse,
	type ErrorContext,
	type EventName,
	type EventPayload
} from './bridge.js';

export interface TestCall {
	readonly name: string;
	readonly payload: unknown;
}

export interface TestBridge<C extends BridgeContract = BridgeContract> {
	/** A real bridge: messages and calls take the same path as in FiveM. */
	readonly bridge: Bridge<C>;
	/** Delivers a message the way `SvelteFX.send` does. */
	emit<K extends EventName<C>>(name: K, data: EventPayload<C, K>): void;
	/** Delivers several messages in one batch, the way `sveltefx.lua` sends a tick. */
	emitBatch(messages: ReadonlyArray<readonly [EventName<C>, unknown]>): void;
	/** Delivers a plain `SendNUIMessage({ action, data })`, without the SvelteFX envelope. */
	emitRaw(message: unknown): void;
	/**
	 * Answers `call(name)` like `SvelteFX.register` in Lua. Throwing (or rejecting) answers with
	 * a Lua error. Returns a function that removes the handler.
	 */
	respond<K extends CallbackName<C>>(
		name: K,
		handler: (
			payload: CallbackRequest<C, K>
		) => CallbackResponse<C, K> | Promise<CallbackResponse<C, K>>
	): () => void;
	/** Every `call()` that reached Lua, in order. */
	readonly calls: readonly TestCall[];
	/** Payloads of the calls to `name`. */
	callsTo<K extends CallbackName<C>>(name: K): Array<CallbackRequest<C, K>>;
	/** Errors the bridge reported (handlers that threw, invalid messages...). */
	readonly errors: ReadonlyArray<{ error: unknown; context: ErrorContext }>;
	/** Applies the updates waiting for the next frame (`bridge.flush()`). */
	flush(): void;
	dispose(): void;
}

/**
 * A bridge wired to an in-memory Lua side, for unit and component tests:
 *
 * ```ts
 * const lua = createTestBridge<Contract>();
 * lua.respond('bank:deposit', ({ amount }) => ({ balance: 100 + amount }));
 * render(Bank, { props: { bridge: lua.bridge } });
 * lua.emit('bank:open', { owner: 'Franklin' });
 * lua.flush();
 * expect(lua.callsTo('bank:deposit')).toEqual([{ amount: 50 }]);
 * ```
 *
 * Calls go through `fetch` and the response envelope `sveltefx.lua` uses, and messages through
 * a `message` event, so validation, timeouts and the inspector behave as in the game. A call
 * nobody answers fails with HTTP 404, like a missing `RegisterNUICallback`.
 */
export function createTestBridge<C extends BridgeContract = BridgeContract>(
	options: Omit<BridgeOptions<C>, 'target' | 'fetch' | 'useMocks'> = {}
): TestBridge<C> {
	const target = new EventTarget();
	const handlers = new Map<string, (payload: any) => unknown>();
	const calls: TestCall[] = [];
	const errors: Array<{ error: unknown; context: ErrorContext }> = [];

	const json = (body: unknown, status = 200) =>
		new Response(JSON.stringify(body), {
			status,
			headers: { 'Content-Type': 'application/json' }
		});

	const fake_fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input instanceof Request ? input.url : input);
		const name = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
		const payload: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
		calls.push({ name, payload });
		const handler = handlers.get(name);
		if (handler === undefined) return new Response('', { status: 404 });
		try {
			const data = await handler(payload);
			return json({ __sfx: PROTOCOL, ok: true, data });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return json({ __sfx: PROTOCOL, ok: false, error: message });
		}
	};

	const bridge = createBridge<C>({
		resource: 'sveltefx-test',
		...options,
		target,
		fetch: fake_fetch as typeof fetch,
		useMocks: false,
		onError(error, context) {
			errors.push({ error, context });
			options.onError?.(error, context);
		}
	});

	const post = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }));

	return {
		bridge,
		emit(name, data) {
			post({ __sfx: PROTOCOL, action: name, data });
		},
		emitBatch(messages) {
			post({
				__sfx: PROTOCOL,
				batch: messages.map(([action, data]) => ({ action, data }))
			});
		},
		emitRaw: post,
		respond(name, handler) {
			handlers.set(name, handler);
			return () => {
				if (handlers.get(name) === handler) handlers.delete(name);
			};
		},
		calls,
		callsTo(name) {
			return calls.filter((call) => call.name === name).map((call) => call.payload as any);
		},
		errors,
		flush: () => bridge.flush(),
		dispose() {
			bridge.dispose();
			handlers.clear();
		}
	};
}
