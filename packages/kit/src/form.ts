import type { StandardSchemaV1 } from '@sveltefx/fivem-bridge';
import { create_store, type ReadableValue } from './store.js';

/** Error messages by field path (`'address.city'`, `'items.0.count'`); `''` for the whole form. */
export type FormErrors = Readonly<Record<string, readonly string[]>>;

export interface FormState<T> {
	readonly values: T;
	readonly errors: FormErrors;
	/** Fields the user has left (blur) or that a submit attempt revealed. */
	readonly touched: Readonly<Record<string, true>>;
	readonly dirty: boolean;
	readonly valid: boolean;
	readonly submitting: boolean;
	/** Error thrown by `onSubmit`, cleared by the next submit. */
	readonly submitError: unknown;
	/**
	 * The errors to display: those of touched fields, or all of them after a submit attempt.
	 * Reactive in templates: `{#each $form.shown.name ?? [] as message}`.
	 */
	readonly shown: FormErrors;
}

/** What a validator function returns: missing, `undefined` or empty lists mean no error. */
export type FormValidationResult = Readonly<Record<string, readonly string[] | undefined>>;

export type FormValidator<T> =
	| StandardSchemaV1<unknown, T>
	| ((values: T) => FormValidationResult | Promise<FormValidationResult>);

export interface FormOptions<T> {
	initial: T;
	/** A Standard Schema (Zod, Valibot, ArkType...) or a function returning errors by path. */
	validate?: FormValidator<T>;
	/** Called with the validated values (the schema's output) when the form is valid. */
	onSubmit?: (values: T) => unknown;
}

export interface Form<T> extends ReadableValue<FormState<T>> {
	/** Sets one field by path (`'name'`, `['items', 0, 'count']`) and validates again. */
	set(path: string | readonly PropertyKey[], value: unknown): void;
	/** Replaces all values. */
	setValues(values: T): void;
	/** Marks a field touched (use on blur) so its errors are shown. */
	touch(path: string | readonly PropertyKey[]): void;
	/** Errors to show for a field now (same as `current.shown[path]`). Not reactive: use `$form.shown` in templates. */
	errorsFor(path: string | readonly PropertyKey[]): readonly string[];
	validate(): Promise<boolean>;
	/** Validates, then calls `onSubmit`. Pass the submit event to prevent the page reload. */
	submit(event?: Event): Promise<boolean>;
	reset(values?: T): void;
}

const path_key = (path: string | readonly PropertyKey[]) =>
	typeof path === 'string' ? path : path.map(String).join('.');

const path_parts = (path: string | readonly PropertyKey[]): readonly PropertyKey[] =>
	typeof path === 'string' ? path.split('.') : path;

function set_in<T>(root: T, parts: readonly PropertyKey[], value: unknown): T {
	if (parts.length === 0) return value as T;
	const [head, ...rest] = parts;
	const source = (root ?? {}) as Record<PropertyKey, unknown>;
	const copy: Record<PropertyKey, unknown> = Array.isArray(source)
		? (source.slice() as unknown as Record<PropertyKey, unknown>)
		: { ...source };
	copy[head as string] = set_in(source[head as string], rest, value);
	return copy as T;
}

type Issue = {
	readonly message: string;
	readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
};

function issue_path(issue: Issue): string {
	return (issue.path ?? [])
		.map((part) => String(typeof part === 'object' ? part.key : part))
		.join('.');
}

/**
 * Form state for NUI pages: values, validation with any Standard Schema, touched fields,
 * submit state and errors. Values are immutable: every change creates a new object.
 */
export function createForm<T>(options: FormOptions<T>): Form<T> {
	let initial = options.initial;
	const state = create_store<FormState<T>>({
		values: initial,
		errors: {},
		touched: {},
		dirty: false,
		valid: true,
		submitting: false,
		submitError: undefined,
		shown: {}
	});
	let validation = 0;

	/** Sets the state with `shown` computed from its errors and touched fields. */
	function put(next: Omit<FormState<T>, 'shown'>) {
		const shown: Record<string, readonly string[]> = {};
		const all = next.touched[''] === true;
		for (const [key, list] of Object.entries(next.errors)) {
			if (list.length > 0 && (all || next.touched[key])) shown[key] = list;
		}
		state.set({ ...next, shown });
	}

	async function run_validation(values: T): Promise<{ errors: FormErrors; output: T }> {
		const validator = options.validate;
		if (validator === undefined) return { errors: {}, output: values };
		if (typeof validator === 'function') {
			const errors: Record<string, readonly string[]> = {};
			for (const [key, list] of Object.entries(await validator(values))) {
				if (list !== undefined && list.length > 0) errors[key] = list;
			}
			return { errors, output: values };
		}
		const result = await validator['~standard'].validate(values);
		if (!result.issues) return { errors: {}, output: result.value };
		const errors: Record<string, string[]> = {};
		for (const issue of result.issues) (errors[issue_path(issue)] ??= []).push(issue.message);
		return { errors, output: values };
	}

	async function validate(): Promise<boolean> {
		const id = ++validation;
		const values = state.current.values;
		const { errors } = await run_validation(values);
		// A later change started another validation: its result wins.
		if (id !== validation) return Object.keys(state.current.errors).length === 0;
		const valid = Object.values(errors).every((list) => list.length === 0);
		put({ ...state.current, errors, valid });
		return valid;
	}

	function change(values: T) {
		put({ ...state.current, values, dirty: values !== initial });
		void validate();
	}

	return {
		subscribe: state.subscribe,
		get current() {
			return state.current;
		},
		set(path, value) {
			change(set_in(state.current.values, path_parts(path), value));
		},
		setValues: change,
		touch(path) {
			const key = path_key(path);
			if (state.current.touched[key]) return;
			put({ ...state.current, touched: { ...state.current.touched, [key]: true } });
		},
		errorsFor(path) {
			return state.current.shown[path_key(path)] ?? [];
		},
		validate,
		async submit(event) {
			event?.preventDefault();
			if (state.current.submitting) return false;
			const id = ++validation;
			put({
				...state.current,
				touched: { ...state.current.touched, '': true },
				submitting: true,
				submitError: undefined
			});
			const { errors, output } = await run_validation(state.current.values);
			const valid = Object.values(errors).every((list) => list.length === 0);
			if (id === validation) put({ ...state.current, errors, valid });
			if (!valid) {
				put({ ...state.current, submitting: false });
				return false;
			}
			try {
				await options.onSubmit?.(output);
				put({ ...state.current, submitting: false });
				return true;
			} catch (error) {
				put({ ...state.current, submitting: false, submitError: error });
				return false;
			}
		},
		reset(values = initial) {
			initial = values;
			validation++;
			put({
				values,
				errors: {},
				touched: {},
				dirty: false,
				valid: true,
				submitting: false,
				submitError: undefined
			});
		}
	};
}
