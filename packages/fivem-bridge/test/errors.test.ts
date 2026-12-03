// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridge, forwardErrors, type ForwardedError } from '../src/index.js';
import { createTestBridge } from '../src/testing.js';

/** Lets the fetch promises of forwarded errors settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

// jsdom prints every error event nobody cancels: these ones are dispatched on purpose
const quiet = (event: Event) => event.preventDefault();
window.addEventListener('error', quiet);

const cleanups: Array<() => void> = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.useRealTimers();
});

function lua() {
	const test = createTestBridge();
	cleanups.push(() => test.dispose());
	const forwarded: ForwardedError[] = [];
	// `respond` is typed by the contract; sfx:error is a reserved name
	(test.respond as (name: string, fn: (payload: any) => unknown) => void)(
		'sfx:error',
		(payload) => {
			forwarded.push(payload);
			return null;
		}
	);
	return { ...test, forwarded };
}

describe('reportError', () => {
	it('goes to onError with a component context by default', () => {
		const test = lua();
		const error = new Error('boom');
		test.bridge.reportError(error);
		test.bridge.reportError('plain', { name: 'Bank' });
		expect(test.errors).toEqual([
			{ error, context: { kind: 'component', name: '' } },
			{ error: 'plain', context: { kind: 'component', name: 'Bank' } }
		]);
		expect(test.forwarded).toEqual([]); // not sent to Lua until forwardErrors()
	});

	it('reaches onReport listeners until they are removed or the bridge is disposed', () => {
		const test = lua();
		const seen: string[] = [];
		const off = test.bridge.onReport((_, context) => seen.push(context.name));
		test.bridge.onReport(() => {
			throw new Error('a broken listener does not stop the others');
		});
		test.bridge.reportError(new Error('a'), { name: 'one' });
		off();
		test.bridge.reportError(new Error('b'), { name: 'two' });
		expect(seen).toEqual(['one']);
		const late: string[] = [];
		test.bridge.onReport((_, context) => late.push(context.name));
		test.dispose();
		test.bridge.reportError(new Error('c'), { name: 'three' });
		expect(late).toEqual([]);
	});
});

describe('forwardErrors', () => {
	it('sends reported errors to Lua with their first stack frames', async () => {
		const test = lua();
		forwardErrors(test.bridge, { window: false });
		test.bridge.on('hud:speed' as never, () => {
			throw new TypeError('speed is not a number');
		});
		test.emit('hud:speed' as never, 1 as never);
		test.bridge.reportError({ code: 42 }, { name: 'Bank' });
		await settle();

		expect(test.forwarded).toHaveLength(2);
		const [handler, component] = test.forwarded;
		expect(handler).toMatchObject({
			kind: 'event-handler',
			name: 'hud:speed',
			message: 'TypeError: speed is not a number'
		});
		expect(handler.stack?.split('\n').length).toBeGreaterThan(0);
		expect(handler.stack?.split('\n').length).toBeLessThanOrEqual(5);
		expect(component).toEqual({ kind: 'component', name: 'Bank', message: '{"code":42}' });
		// onError still gets them
		expect(test.errors.map((e) => e.context.kind)).toEqual(['event-handler', 'component']);
	});

	it('forwards uncaught errors and unhandled rejections of the page', async () => {
		const test = lua();
		forwardErrors(test.bridge);
		window.dispatchEvent(
			new ErrorEvent('error', {
				error: new RangeError('too far'),
				message: 'too far',
				filename: 'https://cfx-nui-demo/assets/index.js',
				lineno: 3,
				colno: 9
			})
		);
		const rejection = new Event('unhandledrejection') as Event & { reason: unknown };
		rejection.reason = new Error('no answer');
		window.dispatchEvent(rejection);
		await settle();
		expect(test.forwarded.map(({ kind, name, message }) => ({ kind, name, message }))).toEqual([
			{
				kind: 'page',
				name: 'https://cfx-nui-demo/assets/index.js:3:9',
				message: 'RangeError: too far'
			},
			{ kind: 'page', name: 'unhandledrejection', message: 'Error: no answer' }
		]);
		// the browser already logs uncaught errors: they do not go to onError
		expect(test.errors).toEqual([]);
	});

	it('sends at most `limit` errors per minute, then how many were dropped', async () => {
		vi.useFakeTimers({ toFake: ['performance', 'Date'] });
		const test = lua();
		forwardErrors(test.bridge, { window: false, limit: 2 });
		for (let i = 0; i < 5; i++) test.bridge.reportError(new Error(`e${i}`));
		await vi.waitFor(() => expect(test.forwarded).toHaveLength(2));
		vi.advanceTimersByTime(60_000);
		test.bridge.reportError(new Error('later'));
		await vi.waitFor(() => expect(test.forwarded).toHaveLength(3));
		expect(test.forwarded.map((e) => e.message)).toEqual([
			'Error: e0',
			'Error: e1',
			'Error: later'
		]);
		expect(test.forwarded[2].dropped).toBe(3);
	});

	it('stops, also on dispose, and never loops when Lua does not answer', async () => {
		const test = createTestBridge(); // no sfx:error handler: HTTP 404, like an older sveltefx.lua
		cleanups.push(() => test.dispose());
		const stop = forwardErrors(test.bridge);
		test.bridge.reportError(new Error('first'));
		await settle();
		expect(test.callsTo('sfx:error' as never)).toHaveLength(1);
		expect(test.errors).toHaveLength(1); // the failed forward itself is not reported

		stop();
		test.bridge.reportError(new Error('second'));
		window.dispatchEvent(new ErrorEvent('error', { error: new Error('third') }));
		await settle();
		expect(test.callsTo('sfx:error' as never)).toHaveLength(1);

		forwardErrors(test.bridge);
		test.dispose();
		window.dispatchEvent(new ErrorEvent('error', { error: new Error('after dispose') }));
		await settle();
		expect(test.callsTo('sfx:error' as never)).toHaveLength(1);
	});

	it('does nothing outside FiveM', async () => {
		const fetch = vi.fn();
		const bridge = createBridge({ target: new EventTarget(), fetch, onError: () => {} });
		cleanups.push(() => bridge.dispose());
		forwardErrors(bridge);
		bridge.reportError(new Error('mock mode'));
		window.dispatchEvent(new ErrorEvent('error', { error: new Error('page') }));
		await settle();
		expect(fetch).not.toHaveBeenCalled();
	});
});
