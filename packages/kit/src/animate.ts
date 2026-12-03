// Physics animations for elements: springs solved analytically (exact at any frame rate),
// tweens and inertia, all driven by one requestAnimationFrame loop for the whole page. A new
// animation of a value that is still moving starts from where it is, at the speed it has, so
// interrupting a spring never jerks. FiveM's CEF (Chromium 103) has no CSS `linear()` easing, so
// springs cannot be handed to CSS; this loop writes `transform` and `opacity`, which the
// compositor draws without layout.
import { currentMotion } from './motion.js';

export interface SpringOptions {
	type?: 'spring';
	/** Default 170. */
	stiffness?: number;
	/** Default 26 (no visible bounce). */
	damping?: number;
	/** Default 1. */
	mass?: number;
	/**
	 * Instead of stiffness and damping: the time the spring takes to look arrived, in ms, and how
	 * much it bounces (0 none, 1 forever). Default bounce 0.25.
	 */
	duration?: number;
	bounce?: number;
	/** Speed to start with, in units per second. Default: the speed the value already has. */
	velocity?: number;
	/** Close enough to the target to stop. Default 0.01 for opacity and scale, 0.5 otherwise. */
	restDelta?: number;
	delay?: number;
}

export interface TweenOptions {
	type: 'tween';
	/** Milliseconds. Default 300. */
	duration?: number;
	/** Easing function, or a cubic Bézier `[x1, y1, x2, y2]`. Default ease-out. */
	ease?: ((t: number) => number) | readonly [number, number, number, number];
	delay?: number;
}

export type Transition = SpringOptions | TweenOptions;

interface Frame {
	value: number;
	velocity: number;
	done: boolean;
}

/** Position (from 0 to 1 of the move) and speed at time `ms`. */
type Generator = (ms: number) => Frame;

function spring_constants(options: SpringOptions) {
	let stiffness = options.stiffness ?? 170;
	let damping = options.damping ?? 26;
	const mass = options.mass ?? 1;
	if (options.duration !== undefined) {
		// same mapping as Motion's visualDuration / bounce
		const root = (2 * Math.PI) / ((options.duration / 1000) * 1.2);
		stiffness = root * root * mass;
		damping =
			2 * Math.min(1, Math.max(0.05, 1 - (options.bounce ?? 0.25))) * Math.sqrt(stiffness * mass);
	}
	return { stiffness, damping, mass };
}

/**
 * The exact motion of a damped spring from `from` to `to` starting at `velocity` (units/s).
 * Returns the value and speed at any time, in ms.
 */
export function springGenerator(
	from: number,
	to: number,
	options: SpringOptions = {},
	velocity = options.velocity ?? 0
): Generator {
	const { stiffness, damping, mass } = spring_constants(options);
	const range = Math.abs(to - from);
	const rest_delta = options.restDelta ?? (range <= 2 ? 0.005 : 0.5);
	const rest_speed = rest_delta * 10;
	const omega = Math.sqrt(stiffness / mass);
	const zeta = damping / (2 * Math.sqrt(stiffness * mass));
	const d = from - to;
	const v = velocity;
	let position: (t: number) => number;
	if (zeta < 1) {
		const wd = omega * Math.sqrt(1 - zeta * zeta);
		const b = (v + zeta * omega * d) / wd;
		position = (t) => Math.exp(-zeta * omega * t) * (d * Math.cos(wd * t) + b * Math.sin(wd * t));
	} else if (zeta === 1) {
		const b = v + omega * d;
		position = (t) => Math.exp(-omega * t) * (d + b * t);
	} else {
		const w = omega * Math.sqrt(zeta * zeta - 1);
		const r1 = -zeta * omega + w;
		const r2 = -zeta * omega - w;
		const a = (v - r2 * d) / (r1 - r2);
		position = (t) => a * Math.exp(r1 * t) + (d - a) * Math.exp(r2 * t);
	}
	return (ms) => {
		const t = ms / 1000;
		const x = position(t);
		const speed = (position(t + 0.0005) - position(t - 0.0005)) / 0.001;
		if (Math.abs(x) <= rest_delta && Math.abs(speed) <= rest_speed) {
			return { value: to, velocity: 0, done: true };
		}
		return { value: to + x, velocity: speed, done: false };
	};
}

/** Time a spring takes to settle, in ms (at most 10 s). */
export function springDuration(options: SpringOptions = {}, velocity = 0): number {
	const generator = springGenerator(0, 1, { restDelta: 0.001, ...options }, velocity);
	let ms = 0;
	while (ms < 10_000 && !generator(ms).done) ms += 5;
	return ms;
}

/**
 * A spring as `easing` + `duration`, for Svelte transitions (`in:fly`, `slideFx`, `popFx`...):
 * Svelte turns the easing into CSS keyframes, overshoot included.
 */
export function springEasing(options: SpringOptions = {}): {
	easing: (t: number) => number;
	duration: number;
} {
	const duration = springDuration(options);
	const generator = springGenerator(0, 1, { restDelta: 0.001, ...options }, 0);
	return {
		duration,
		easing: (t) => (t >= 1 ? 1 : generator(t * duration).value)
	};
}

function bezier(x1: number, y1: number, x2: number, y2: number) {
	const at = (a: number, b: number, t: number) =>
		3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
	return (x: number) => {
		if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
		let lo = 0;
		let hi = 1;
		let t = x;
		for (let i = 0; i < 24; i++) {
			const value = at(x1, x2, t);
			if (Math.abs(value - x) < 1e-5) break;
			if (value < x) lo = t;
			else hi = t;
			t = (lo + hi) / 2;
		}
		return at(y1, y2, t);
	};
}

const ease_out = bezier(0.16, 1, 0.3, 1);

function tween_generator(from: number, to: number, options: TweenOptions): Generator {
	const duration = Math.max(1, options.duration ?? 300);
	const ease = Array.isArray(options.ease)
		? bezier(...(options.ease as [number, number, number, number]))
		: ((options.ease as ((t: number) => number) | undefined) ?? ease_out);
	const value = (ms: number) => from + (to - from) * ease(Math.min(1, ms / duration));
	return (ms) => {
		if (ms >= duration) return { value: to, velocity: 0, done: true };
		return {
			value: value(ms),
			velocity: (value(ms + 1) - value(Math.max(0, ms - 1))) * 500,
			done: false
		};
	};
}

export interface InertiaOptions {
	/** Speed at release, units/s. */
	velocity: number;
	/** How far a throw goes: the target is `power × velocity` away. Default 0.8. */
	power?: number;
	/** How long it glides, ms. Default 350. */
	timeConstant?: number;
	min?: number;
	max?: number;
	/** Moves the natural resting point (snap to a grid or to fixed points). */
	modifyTarget?: (target: number) => number;
	/** Spring used to come back inside `min` / `max`. Default stiffness 500, damping 30. */
	bounce?: SpringOptions;
}

/** A throw: glides and slows down, then springs back inside `min` / `max` if it crossed one. */
export function inertiaGenerator(from: number, options: InertiaOptions): Generator {
	const { min = -Infinity, max = Infinity } = options;
	const bounce = { stiffness: 500, damping: 30, ...options.bounce };
	const outside = (v: number) => v < min || v > max;
	const nearest = (v: number) => (v < min ? min : max);
	if (outside(from)) return springGenerator(from, nearest(from), bounce, options.velocity);
	const power = options.power ?? 0.8;
	const time_constant = options.timeConstant ?? 350;
	let target = from + power * options.velocity;
	if (options.modifyTarget) target = options.modifyTarget(target);
	if (options.modifyTarget && !outside(target)) {
		// a snap point: a spring lands exactly on it, keeping the speed of the throw
		return springGenerator(from, target, { stiffness: 300, damping: 35 }, options.velocity);
	}
	const amplitude = target - from;
	let boundary: Generator | null = null;
	let switch_at = 0;
	return (ms) => {
		if (boundary) return boundary(ms - switch_at);
		const decay = Math.exp(-ms / time_constant);
		const value = target - amplitude * decay;
		const velocity = (amplitude / time_constant) * decay * 1000;
		if (outside(value)) {
			boundary = springGenerator(value, nearest(value), bounce, velocity);
			switch_at = ms;
			return boundary(0);
		}
		const done = Math.abs(amplitude * decay) < 0.5;
		return { value: done ? target : value, velocity: done ? 0 : velocity, done };
	};
}

// --- values of elements ------------------------------------------------------------------------

/** Properties folded into `transform` (Chromium 103 has no separate `translate` / `scale`). */
const TRANSFORMS = {
	x: 0,
	y: 0,
	scale: 1,
	scaleX: 1,
	scaleY: 1,
	rotate: 0,
	/** Used by `layout`: where the element was, relative to where it is laid out now. */
	layoutX: 0,
	layoutY: 0,
	layoutScaleX: 1,
	layoutScaleY: 1
} as const;
type TransformKey = keyof typeof TRANSFORMS;

const UNITLESS = new Set(['opacity', 'zIndex', 'flexGrow', 'flexShrink', 'order', 'scale']);

export type AnimatableValues = Partial<Record<Exclude<TransformKey, `layout${string}`>, number>> & {
	opacity?: number;
	[css: string]: number | string | undefined;
};

interface Running {
	generator: Generator;
	start: number;
	/** Colors: the generator runs from 0 to 1 between these. */
	colors?: [number[], number[]];
	resolve: () => void;
}

interface ElementValues {
	element: HTMLElement | SVGElement;
	values: Map<string, number>;
	velocities: Map<string, number>;
	colors: Map<string, number[]>;
	running: Map<string, Running>;
	/** Border radius to correct under a layout scale, in px. */
	radius: number;
}

const elements = new WeakMap<Element, ElementValues>();
const active = new Set<ElementValues>();
let frame = 0;

/** The values `animate`, `draggable` and `layout` keep for an element. */
export function valuesOf(element: Element): ElementValues {
	let state = elements.get(element);
	if (!state) {
		state = {
			element: element as HTMLElement,
			values: new Map(),
			velocities: new Map(),
			colors: new Map(),
			running: new Map(),
			radius: 0
		};
		elements.set(element, state);
	}
	return state;
}

const camel_to_css = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const is_transform = (key: string): key is TransformKey => key in TRANSFORMS;

function parse_color(value: string): number[] | null {
	const hex = /^#([\da-f]{3,8})$/i.exec(value.trim());
	if (hex) {
		let digits = hex[1];
		if (digits.length <= 4) digits = [...digits].map((c) => c + c).join('');
		const n = (i: number) => parseInt(digits.slice(i, i + 2), 16);
		return [n(0), n(2), n(4), digits.length === 8 ? n(6) / 255 : 1];
	}
	const rgb = /^rgba?\(([^)]+)\)$/i.exec(value.trim());
	if (!rgb) return null;
	const parts = rgb[1]
		.split(/[\s,/]+/)
		.filter(Boolean)
		.map(Number.parseFloat);
	if (parts.length < 3 || parts.some(Number.isNaN)) return null;
	return [parts[0], parts[1], parts[2], parts[3] ?? 1];
}

/** Current value of `key` on the element: what is moving, or what the page shows. */
function current(state: ElementValues, key: string): number {
	const known = state.values.get(key);
	if (known !== undefined) return known;
	if (is_transform(key)) return TRANSFORMS[key];
	const style = getComputedStyle(state.element);
	const value = Number.parseFloat(style.getPropertyValue(camel_to_css(key)));
	return Number.isNaN(value) ? (key === 'opacity' ? 1 : 0) : value;
}

function current_color(state: ElementValues, key: string): number[] | null {
	return (
		state.colors.get(key) ??
		parse_color(getComputedStyle(state.element).getPropertyValue(camel_to_css(key)))
	);
}

function write(state: ElementValues) {
	const { element, values } = state;
	const style = element.style;
	let transform = '';
	const v = (key: TransformKey) => values.get(key) ?? TRANSFORMS[key];
	const lx = v('layoutX');
	const ly = v('layoutY');
	const lsx = v('layoutScaleX');
	const lsy = v('layoutScaleY');
	if (lx || ly) transform += `translate3d(${lx}px, ${ly}px, 0) `;
	if (lsx !== 1 || lsy !== 1) transform += `scale(${lsx}, ${lsy}) `;
	const x = v('x');
	const y = v('y');
	if (x || y) transform += `translate3d(${x}px, ${y}px, 0) `;
	const rotate = v('rotate');
	if (rotate) transform += `rotate(${rotate}deg) `;
	const scale = v('scale');
	const sx = v('scaleX') * scale;
	const sy = v('scaleY') * scale;
	if (sx !== 1 || sy !== 1) transform += `scale(${sx}, ${sy})`;
	if ([...values.keys()].some(is_transform)) style.transform = transform.trim() || 'none';
	if (state.radius) {
		style.borderRadius =
			lsx !== 1 || lsy !== 1 ? `${state.radius / lsx}px / ${state.radius / lsy}px` : '';
	}
	for (const [key, value] of values) {
		if (is_transform(key)) continue;
		style.setProperty(camel_to_css(key), UNITLESS.has(key) ? String(value) : `${value}px`);
	}
	for (const [key, color] of state.colors) {
		const [r, g, b, a] = color;
		style.setProperty(
			camel_to_css(key),
			`rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.min(1, Math.max(0, a))})`
		);
	}
}

function tick(time: number) {
	frame = 0;
	for (const state of active) {
		for (const [key, run] of state.running) {
			const result = run.generator(Math.max(0, time - run.start));
			if (run.colors) {
				const [from, to] = run.colors;
				state.colors.set(
					key,
					from.map((f, i) => f + (to[i] - f) * result.value)
				);
			} else {
				state.values.set(key, result.value);
				state.velocities.set(key, result.velocity);
			}
			if (result.done) {
				state.running.delete(key);
				state.velocities.set(key, 0);
				run.resolve();
			}
		}
		write(state);
		if (state.running.size === 0) active.delete(state);
	}
	if (active.size) frame = requestAnimationFrame(tick);
}

function start_loop() {
	if (frame === 0 && typeof requestAnimationFrame === 'function') {
		frame = requestAnimationFrame(tick);
	}
}

/** Sets values at once, stopping what moves them. */
export function setValues(element: Element, values: AnimatableValues) {
	const state = valuesOf(element);
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) continue;
		stop_value(state, key);
		if (typeof value === 'number') state.values.set(key, value);
		else {
			const color = parse_color(value);
			if (color) state.colors.set(key, color);
			else (element as HTMLElement).style.setProperty(camel_to_css(key), value);
		}
	}
	write(state);
}

function stop_value(state: ElementValues, key: string) {
	const run = state.running.get(key);
	if (!run) return;
	state.running.delete(key);
	run.resolve();
}

/** Speed of a value now, in units per second. */
export function velocityOf(element: Element, key: string): number {
	return elements.get(element)?.velocities.get(key) ?? 0;
}

/** Current value (what is on screen), for keys `animate` knows. */
export function valueOf(element: Element, key: string): number {
	return current(valuesOf(element), key);
}

export interface AnimationControls {
	/** Resolves when every value arrived or was taken over by another animation. */
	finished: Promise<void>;
	/** Stops where the values are. */
	stop(): void;
}

/**
 * Animates an element's values: `x`, `y`, `scale`, `scaleX`, `scaleY`, `rotate` (degrees),
 * `opacity`, any numeric CSS property in px, and colors. Springs by default. A value still moving
 * from an earlier call continues from where it is, at its speed.
 *
 * With reduced motion, movements jump and only opacity and colors animate; with animations off,
 * everything jumps.
 */
export function animate(
	element: Element,
	values: AnimatableValues,
	transition: Transition & { [key: string]: unknown } = {}
): AnimationControls {
	const state = valuesOf(element);
	const motion = currentMotion();
	const promises: Array<Promise<void>> = [];
	const keys: string[] = [];
	const start =
		(typeof performance === 'object' ? performance.now() : Date.now()) + (transition.delay ?? 0);
	const instant: AnimatableValues = {};
	for (const [key, target] of Object.entries(values)) {
		if (target === undefined) continue;
		const per_key = (transition as Record<string, unknown>)[key];
		const options = (per_key && typeof per_key === 'object' ? per_key : transition) as Transition;
		const moves = is_transform(key) || (UNITLESS.has(key) === false && key !== 'opacity');
		if (
			motion === 'none' ||
			(motion === 'reduced' && moves && typeof target === 'number') ||
			typeof requestAnimationFrame !== 'function'
		) {
			instant[key] = target;
			continue;
		}
		let colors: [number[], number[]] | undefined;
		let from: number;
		let to: number;
		if (typeof target === 'string') {
			const to_color = parse_color(target);
			const from_color = to_color && current_color(state, key);
			if (!to_color || !from_color) {
				instant[key] = target;
				continue;
			}
			colors = [from_color, to_color];
			from = 0;
			to = 1;
		} else {
			from = current(state, key);
			to = target;
		}
		const velocity = colors ? 0 : (state.velocities.get(key) ?? 0);
		stop_value(state, key);
		const generator =
			options.type === 'tween'
				? tween_generator(from, to, options)
				: springGenerator(from, to, options, options.velocity ?? velocity);
		if (!colors) state.values.set(key, from);
		promises.push(
			new Promise<void>((resolve) => {
				state.running.set(key, { generator, start, colors, resolve });
			})
		);
		keys.push(key);
	}
	if (Object.keys(instant).length) setValues(element, instant);
	if (keys.length) {
		active.add(state);
		start_loop();
	}
	return {
		finished: Promise.all(promises).then(() => undefined),
		stop() {
			for (const key of keys) stop_value(state, key);
		}
	};
}

/** Runs a generator on one value (used by `draggable` for throws). */
export function animateWith(element: Element, key: string, generator: Generator): Promise<void> {
	const state = valuesOf(element);
	stop_value(state, key);
	if (typeof requestAnimationFrame !== 'function') {
		let ms = 0;
		let result = generator(0);
		while (!result.done && ms < 10_000) result = generator((ms += 16));
		state.values.set(key, result.value);
		write(state);
		return Promise.resolve();
	}
	const start = typeof performance === 'object' ? performance.now() : Date.now();
	const done = new Promise<void>((resolve) => {
		state.running.set(key, { generator, start, resolve });
	});
	active.add(state);
	start_loop();
	return done;
}

/** Stops every animation of the element where it is. */
export function stopAnimations(element: Element, keys?: readonly string[]) {
	const state = elements.get(element);
	if (!state) return;
	for (const key of keys ?? [...state.running.keys()]) stop_value(state, key);
}

/** Writes a value without animation and without stopping what else moves (drag, layout). */
export function writeValues(element: Element, values: Record<string, number>, radius?: number) {
	const state = valuesOf(element);
	for (const [key, value] of Object.entries(values)) {
		stop_value(state, key);
		state.values.set(key, value);
	}
	if (radius !== undefined) state.radius = radius;
	write(state);
}

/** Delays for a list that comes in one item after the other: `delay: stagger(50)(index)`. */
export function stagger(
	gap: number,
	options: { start?: number; from?: 'first' | 'last' | 'center' | number; count?: number } = {}
) {
	return (index: number, count = options.count ?? 0) => {
		const from = options.from ?? 'first';
		const origin =
			from === 'first'
				? 0
				: from === 'last'
					? count - 1
					: from === 'center'
						? (count - 1) / 2
						: from;
		return (options.start ?? 0) + Math.abs(index - origin) * gap;
	};
}
