/** @import { ComponentContext, Effect } from '#client' */
// SvelteFX fork addition (see docs/compatibility.md): a development-only hook for DevTools.
// Nothing happens unless a tool sets `globalThis.__SVELTEFX_DEVTOOLS__`; every call site is
// guarded by `DEV`, so production builds contain none of this.
import { FILENAME, HMR } from '../../../constants.js';
import { DESTROYED } from '../constants.js';

/**
 * @typedef {{
 *   component?: (info: {
 *     context: ComponentContext;
 *     parent: ComponentContext | null;
 *     fn: Function | null;
 *     name: string;
 *     file: string | null;
 *     alive: () => boolean;
 *   }) => void;
 *   profiling?: boolean;
 *   effect?: (component: Function | null, duration: number) => void;
 *   flush?: (duration: number) => void;
 * }} DevtoolsHook
 */

/** @returns {DevtoolsHook | null} */
export function get_devtools_hook() {
	return /** @type {any} */ (globalThis).__SVELTEFX_DEVTOOLS__ ?? null;
}

/**
 * Reports a component instance being created.
 * @param {ComponentContext} context
 * @param {any} fn the component function
 */
export function devtools_component(context, fn) {
	var hook = get_devtools_hook();
	if (hook === null || hook.component === undefined) return;

	var effect = /** @type {Effect | null} */ (context.r);
	// With HMR, `fn` is the `wrapper` that `hmr()` returns; the compiled component is `fn[HMR].fn`.
	var original = fn && fn[HMR] ? fn[HMR].fn : fn;
	hook.component({
		context,
		parent: context.p,
		fn: fn ?? null,
		name: (original && original.name) || 'Anonymous',
		file: (fn && fn[FILENAME]) ?? null,
		alive: () => effect === null || (effect.f & DESTROYED) === 0
	});
}

/** @returns {number} a start time when profiling, otherwise -1 */
export function devtools_effect_start() {
	var hook = get_devtools_hook();
	return hook !== null && hook.profiling ? performance.now() : -1;
}

/**
 * @param {Effect} effect
 * @param {number} start
 */
export function devtools_effect_end(effect, start) {
	if (start < 0) return;
	get_devtools_hook()?.effect?.(effect.component_function ?? null, performance.now() - start);
}

/**
 * @param {number} start
 */
export function devtools_flush_end(start) {
	if (start < 0) return;
	get_devtools_hook()?.flush?.(performance.now() - start);
}
