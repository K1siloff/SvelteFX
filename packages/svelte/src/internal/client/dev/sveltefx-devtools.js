/** @import { ComponentContext, Effect, Value } from '#client' */
// SvelteFX fork addition (see docs/compatibility.md): a development-only hook for DevTools.
// Nothing happens unless a tool sets `globalThis.__SVELTEFX_DEVTOOLS__`; every call site is
// guarded by `DEV`, so production builds contain none of this.
import { FILENAME, HMR } from '../../../constants.js';
import { DESTROYED } from '../constants.js';
import { component_context } from '../context.js';
import { run_of } from '../runtime.js';

/**
 * @typedef {{
 *   component?: (info: {
 *     context: ComponentContext;
 *     parent: ComponentContext | null;
 *     fn: Function | null;
 *     name: string;
 *     file: string | null;
 *     alive: () => boolean;
 *     owner: () => ComponentContext | null;
 *   }) => void;
 *   profiling?: boolean;
 *   effect?: (component: Function | null, duration: number, causes: DevtoolsCause[]) => void;
 *   flush?: (duration: number) => void;
 * }} DevtoolsHook
 */

/**
 * A dependency whose value changed since the effect last ran: why it ran again. `label` is the
 * name of the `$state` / `$derived` declaration (development builds tag them), or null.
 * @typedef {{ label: string | null; value: unknown }} DevtoolsCause
 */

/** @typedef {{ deps: Value[]; dv: number[] }} DevtoolsRun */

/**
 * The component whose code is running: its setup, one of its effects or a teardown. Lets tools
 * attribute what that code creates (listeners, timers...) to the component.
 * @returns {ComponentContext | null}
 */
function owner() {
	return component_context;
}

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
		alive: () => effect === null || (effect.f & DESTROYED) === 0,
		owner
	});
}

/** @returns {number} a start time when profiling, otherwise -1 */
export function devtools_effect_start() {
	var hook = get_devtools_hook();
	return hook !== null && hook.profiling ? performance.now() : -1;
}

/**
 * While profiling, what the effect read on its previous run, with the versions it saw (`dv` is
 * updated in place, so it is copied; `deps` never is).
 * @param {Effect} effect
 * @param {number} start
 * @returns {DevtoolsRun | null}
 */
export function devtools_effect_before(effect, start) {
	if (start < 0) return null;
	var run = run_of(effect);
	return run.deps !== null && run.dv !== null ? { deps: run.deps, dv: run.dv.slice() } : null;
}

/**
 * The dependencies the effect read on both runs with a different version: what changed. Uses
 * the versions the runs recorded, so nothing is computed again for the DevTools.
 * @param {Effect} effect
 * @param {DevtoolsRun | null} before
 * @returns {DevtoolsCause[]}
 */
function causes_of(effect, before) {
	if (before === null) return [];
	var run = run_of(effect);
	var deps = run.deps;
	var dv = run.dv;
	if (deps === null || dv === null) return [];
	/** @type {DevtoolsCause[]} */
	var causes = [];
	for (var i = 0; i < deps.length; i++) {
		var j = before.deps.indexOf(deps[i]);
		if (j !== -1 && before.dv[j] !== dv[i]) {
			causes.push({ label: deps[i].label ?? null, value: deps[i].v });
		}
	}
	return causes;
}

/**
 * @param {Effect} effect
 * @param {number} start
 * @param {DevtoolsRun | null} before
 */
export function devtools_effect_end(effect, start, before) {
	if (start < 0) return;
	var duration = performance.now() - start;
	var hook = get_devtools_hook();
	hook?.effect?.(effect.component_function ?? null, duration, causes_of(effect, before));
}

/**
 * @param {number} start
 */
export function devtools_flush_end(start) {
	if (start < 0) return;
	get_devtools_hook()?.flush?.(performance.now() - start);
}
