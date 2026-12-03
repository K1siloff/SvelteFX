import { flip, type AnimationConfig } from 'svelte/animate';
import { cubicOut } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';
import { create_store, select, type BasicStore, type ReadableValue } from './store.js';

/**
 * - `system`: follow the operating system (`prefers-reduced-motion`), the default;
 * - `full`: always move;
 * - `reduced`: fades instead of movements (WCAG 2.3.3);
 * - `none`: no animation at all, for players who want the page to change instantly.
 */
export type MotionPreference = 'system' | 'full' | 'reduced' | 'none';

/** What the kit's transitions do now: `full`, `reduced` or `none`. */
export type Motion = Exclude<MotionPreference, 'system'>;

/**
 * Player preference read by every kit transition (and the kit components that use them). Save it
 * with the player's settings, for example in a `createState` persisted in the KVP, and set it here.
 */
export const motionPreference: BasicStore<MotionPreference> =
	/* @__PURE__ */ create_store<MotionPreference>('system');

/** The motion the transitions apply now, with `system` resolved. */
export function currentMotion(): Motion {
	const preference = motionPreference.current;
	if (preference !== 'system') return preference;
	return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
		? 'reduced'
		: 'full';
}

/**
 * `currentMotion()` as a store, updated when `motionPreference` changes: `$motion` in a component.
 * With `system`, it reads the system setting when the preference changes or a subscriber comes.
 */
export const motion: ReadableValue<Motion> = /* @__PURE__ */ select(motionPreference, () =>
	currentMotion()
);

/** `ms`, or `0` when the player turned animations off: for `Tween`, `Spring` or your own code. */
export function motionDuration(ms: number): number {
	return currentMotion() === 'none' ? 0 : ms;
}

export interface FxParams {
	delay?: number;
	/** Milliseconds. */
	duration?: number;
	easing?: (t: number) => number;
}

export interface SlideFxParams extends FxParams {
	/** Edge the element comes from (and leaves to). Default `bottom`. */
	from?: 'left' | 'right' | 'top' | 'bottom';
	/** Pixels travelled. Default 16. */
	distance?: number;
}

export interface PopFxParams extends FxParams {
	/** Scale at the start of the intro and the end of the outro. Default 0.94. */
	scale?: number;
}

type Direction = { direction?: 'in' | 'out' | 'both' };

/**
 * Shared part of the kit transitions: only `opacity` and `transform` change, which Chromium (and
 * FiveM's CEF) animates on the compositor without layout. An element that leaves (`out:`) stops
 * taking clicks and focus at once, so a closing dialog does not swallow the next click.
 */
function fx(
	node: Element,
	params: FxParams,
	options: Direction | undefined,
	duration: number,
	transform: ((u: number) => string) | null
): TransitionConfig {
	if (options?.direction === 'out') {
		node.setAttribute('inert', '');
		(node as HTMLElement).style.pointerEvents = 'none';
	}
	const motion = currentMotion();
	const style = getComputedStyle(node);
	const opacity = style.opacity === '' ? 1 : +style.opacity;
	const base = style.transform === 'none' ? '' : style.transform;
	if (motion === 'none') return { delay: 0, duration: 0 };
	const move = motion === 'full' ? transform : null;
	return {
		delay: params.delay ?? 0,
		duration: params.duration ?? duration,
		easing: params.easing ?? cubicOut,
		css: (t, u) =>
			`opacity: ${t * opacity}` + (move ? `; transform: ${base ? base + ' ' : ''}${move(u)}` : '')
	};
}

/** Fades in and out. */
export function fadeFx(
	node: Element,
	params: FxParams = {},
	options?: Direction
): TransitionConfig {
	return fx(node, params, options, 150, null);
}

/** Slides in from an edge and fades; a fade only with reduced motion. */
export function slideFx(
	node: Element,
	params: SlideFxParams = {},
	options?: Direction
): TransitionConfig {
	const distance = params.distance ?? 16;
	const from = params.from ?? 'bottom';
	const sign = from === 'left' || from === 'top' ? -1 : 1;
	const axis = from === 'left' || from === 'right' ? 'X' : 'Y';
	return fx(node, params, options, 180, (u) => `translate${axis}(${sign * distance * u}px)`);
}

/** Grows from slightly smaller and fades: dialogs, popovers. A fade only with reduced motion. */
export function popFx(
	node: Element,
	params: PopFxParams = {},
	options?: Direction
): TransitionConfig {
	const scale = params.scale ?? 0.94;
	return fx(node, params, options, 160, (u) => `scale(${1 - (1 - scale) * u})`);
}

/**
 * `animate:flipFx` for keyed lists (inventory slots, notifications): moves the items to their new
 * place like `svelte/animate`'s `flip`, and not at all with reduced motion or animations off.
 */
export function flipFx(
	node: Element,
	rects: { from: DOMRect; to: DOMRect },
	params: FxParams = {}
): AnimationConfig {
	if (currentMotion() !== 'full') return { delay: 0, duration: 0 };
	return flip(node, rects, {
		delay: params.delay,
		duration: params.duration ?? 200,
		easing: params.easing ?? cubicOut
	});
}
