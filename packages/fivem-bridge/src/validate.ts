/**
 * Minimal copy of the Standard Schema v1 interface (https://standardschema.dev),
 * implemented by Zod, Valibot, ArkType and others. Copied so the bridge has no dependency.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
	readonly '~standard': {
		readonly version: 1;
		readonly vendor: string;
		readonly validate: (
			value: unknown
		) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
		readonly types?: { readonly input: Input; readonly output: Output } | undefined;
	};
}

export type StandardSchemaResult<Output> =
	| { readonly value: Output; readonly issues?: undefined }
	| {
			readonly issues: ReadonlyArray<{
				readonly message: string;
				readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
			}>;
	  };

/** Either a Standard Schema or a type guard. */
export type Validator<T> = StandardSchemaV1<unknown, T> | ((value: unknown) => value is T);

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; issues: string[] };

function format_path(path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined) {
	if (!path || path.length === 0) return '';
	return (
		path.map((segment) => String(typeof segment === 'object' ? segment.key : segment)).join('.') +
		': '
	);
}

function from_standard<T>(result: StandardSchemaResult<T>): ValidationResult<T> {
	if (result.issues) {
		return {
			ok: false,
			issues: result.issues.map((issue) => format_path(issue.path) + issue.message)
		};
	}
	return { ok: true, value: result.value };
}

/**
 * Runs a validator. Synchronous validators return synchronously, so that
 * high-frequency messages are not delayed by a microtask when no async schema is used.
 */
export function run_validator<T>(
	validator: Validator<T>,
	value: unknown
): ValidationResult<T> | Promise<ValidationResult<T>> {
	if (typeof validator === 'function') {
		return validator(value)
			? { ok: true, value: value as T }
			: { ok: false, issues: ['type guard rejected the value'] };
	}

	const result = validator['~standard'].validate(value);
	return result instanceof Promise ? result.then(from_standard) : from_standard(result);
}
