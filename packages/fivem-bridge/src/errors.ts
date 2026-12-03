/** Base class of every error raised by the bridge. */
export class NuiError extends Error {
	/** Callback or event name involved. */
	readonly target: string;

	constructor(message: string, target: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = 'NuiError';
		this.target = target;
	}
}

/** A NUI callback did not answer within the configured timeout. */
export class NuiTimeoutError extends NuiError {
	readonly timeout: number;

	constructor(target: string, timeout: number) {
		super(`NUI callback "${target}" did not respond within ${timeout} ms`, target);
		this.name = 'NuiTimeoutError';
		this.timeout = timeout;
	}
}

/** A call was cancelled through its `AbortSignal` or because the bridge was disposed. */
export class NuiAbortError extends NuiError {
	constructor(target: string, reason?: unknown) {
		super(`NUI callback "${target}" was aborted`, target, { cause: reason });
		this.name = 'NuiAbortError';
	}
}

/** The Lua handler failed (`SvelteFX.register` reports `ok = false`) or the HTTP request failed. */
export class NuiCallbackError extends NuiError {
	constructor(target: string, message: string, options?: { cause?: unknown }) {
		super(`NUI callback "${target}" failed: ${message}`, target, options);
		this.name = 'NuiCallbackError';
	}
}

/** A payload did not match the validator registered for it. */
export class NuiValidationError extends NuiError {
	readonly issues: readonly string[];

	constructor(target: string, kind: 'event' | 'response', issues: readonly string[]) {
		super(`Invalid ${kind} payload for "${target}": ${issues.join('; ')}`, target);
		this.name = 'NuiValidationError';
		this.issues = issues;
	}
}
