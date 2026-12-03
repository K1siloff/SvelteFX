import { RESERVED, type Bridge, type BridgeContract, type ErrorContext } from './bridge.js';

export interface ForwardErrorsOptions {
	/** Also forward uncaught errors and unhandled rejections of the page. Default `true`. */
	window?: boolean;
	/** Errors sent per minute at most; the next ones are counted and the count sent later. Default 20. */
	limit?: number;
}

/** What `sveltefx.lua` receives on `sfx:error`. */
export interface ForwardedError {
	kind: ErrorContext['kind'];
	name: string;
	message: string;
	/** The first frames of the stack, when there is one. */
	stack?: string;
	/** Errors not sent since the last one because of `limit`. */
	dropped?: number;
}

const STACK_FRAMES = 5;
const MESSAGE_LIMIT = 1000;

/** Message and first stack frames of anything thrown. */
function describe_error(error: unknown): { message: string; stack?: string } {
	if (error instanceof Error) {
		const frames = (error.stack ?? '')
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line.startsWith('at ') || line.includes('@'))
			.slice(0, STACK_FRAMES);
		const message = `${error.name}: ${error.message}`.slice(0, MESSAGE_LIMIT);
		return frames.length ? { message, stack: frames.join('\n') } : { message };
	}
	let message: string;
	try {
		message = typeof error === 'string' ? error : (JSON.stringify(error) ?? String(error));
	} catch {
		message = String(error);
	}
	return { message: message.slice(0, MESSAGE_LIMIT) };
}

/**
 * Sends the page's errors to Lua, which prints them in the F8 console and gives them to
 * `SvelteFX.onPageError`: what the bridge reports (handlers that throw, invalid messages,
 * `reportError()`), and with `window` the uncaught errors and unhandled rejections of the page.
 * Without it, NUI errors only show in the CEF DevTools (`nui_devtools`).
 *
 * Outside FiveM nothing is sent (the mocks have no `sfx:error`). Stops when the bridge is
 * disposed, or with the function it returns. A separate function, so a page that does not use it does not bundle it.
 */
export function forwardErrors<C extends BridgeContract>(
	bridge: Bridge<C>,
	options: ForwardErrorsOptions = {}
): () => void {
	const limit = options.limit ?? 20;
	const call = bridge.call as unknown as (
		name: string,
		payload: unknown,
		options: { timeout: number }
	) => Promise<unknown>;
	let window_start = Date.now();
	let sent = 0;
	let dropped = 0;
	let stopped = false;

	function forward(error: unknown, context: ErrorContext) {
		if (stopped) return;
		const time = Date.now();
		if (time - window_start >= 60_000) {
			window_start = time;
			sent = 0;
		}
		if (sent >= limit) {
			dropped++;
			return;
		}
		sent++;
		const payload: ForwardedError = {
			kind: context.kind,
			name: context.name,
			...describe_error(error),
			...(dropped ? { dropped } : {})
		};
		dropped = 0;
		// a failed forward is dropped, never reported: it would be forwarded again
		call(RESERVED.error, payload, { timeout: 5000 }).catch(() => {});
	}

	const page = options.window === false ? undefined : globalThis;
	const on_page_error = (event: Event) => {
		const error_event = event as ErrorEvent;
		const where = error_event.filename
			? `${error_event.filename}:${error_event.lineno}:${error_event.colno}`
			: 'window';
		forward(error_event.error ?? error_event.message, { kind: 'page', name: where });
	};
	const on_rejection = (event: Event) => {
		forward((event as PromiseRejectionEvent).reason, { kind: 'page', name: 'unhandledrejection' });
	};
	const listening = typeof page?.addEventListener === 'function';
	if (listening) {
		page.addEventListener('error', on_page_error);
		page.addEventListener('unhandledrejection', on_rejection);
	}
	const off = bridge.onReport(forward);
	const off_dispose = bridge.onDispose(stop);

	function stop() {
		if (stopped) return;
		stopped = true;
		off();
		off_dispose();
		if (listening) {
			page.removeEventListener('error', on_page_error);
			page.removeEventListener('unhandledrejection', on_rejection);
		}
	}
	return stop;
}
