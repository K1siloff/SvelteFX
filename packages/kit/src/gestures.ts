// Element states that animate (hover, press, focus, in view) and dragging with throws, built on
// `animate`. Actions: `use:animated={...}`, `use:draggable={...}`, `use:inView={...}`.
import {
	animate,
	animateWith,
	inertiaGenerator,
	springGenerator,
	stopAnimations,
	valueOf,
	writeValues,
	type AnimatableValues,
	type SpringOptions,
	type Transition
} from './animate.js';

// --- in view ------------------------------------------------------------------------------------

export interface InViewOptions {
	/** Part of the element that must be visible, 0 to 1. Default 0.2. */
	amount?: number;
	/** Margin around the view, as in CSS (`'0px 0px -10% 0px'`). */
	margin?: string;
	/** Stop watching after the first entry. Default `false`. */
	once?: boolean;
	onEnter?: (entry: IntersectionObserverEntry) => void;
	onLeave?: (entry: IntersectionObserverEntry) => void;
}

/** Tells when the element comes into view and leaves it (`IntersectionObserver`). */
export function inView(node: Element, options: InViewOptions = {}) {
	let current = options;
	let observer: IntersectionObserver | undefined;
	const start = () => {
		observer?.disconnect();
		if (typeof IntersectionObserver !== 'function') return;
		observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						current.onEnter?.(entry);
						if (current.once) observer?.disconnect();
					} else current.onLeave?.(entry);
				}
			},
			{ threshold: current.amount ?? 0.2, rootMargin: current.margin ?? '0px' }
		);
		observer.observe(node);
	};
	start();
	return {
		update(next: InViewOptions = {}) {
			const restart = next.amount !== current.amount || next.margin !== current.margin;
			current = next;
			if (restart) start();
		},
		destroy() {
			observer?.disconnect();
		}
	};
}

// --- animated -----------------------------------------------------------------------------------

export interface AnimatedOptions {
	/** Values set when the element appears, before anything animates. */
	initial?: AnimatableValues;
	/** Values to animate to; animated again whenever they change. */
	animate?: AnimatableValues;
	/** While the mouse is over the element. */
	hover?: AnimatableValues;
	/** While a pointer presses it (or Enter / Space on a focused element). */
	press?: AnimatableValues;
	/** While it has the keyboard focus. */
	focus?: AnimatableValues;
	/** Once it comes into view (from `initial`). */
	inView?: AnimatableValues;
	/** Options of the in-view check. `once` defaults to `true` here. */
	viewport?: Omit<InViewOptions, 'onEnter' | 'onLeave'>;
	/** Spring or tween for every value; a key per value overrides it (`{ opacity: { type: 'tween' } }`). */
	transition?: Transition & { [key: string]: unknown };
}

/**
 * Animates the element to `animate`, with `hover`, `press`, `focus` and `inView` layered on top
 * while they apply, like Motion's `animate` / `whileHover` / `whileTap` / `whileFocus` /
 * `whileInView`. A value no layer sets any more goes back to where it started.
 */
export function animated(node: HTMLElement | SVGElement, options: AnimatedOptions = {}) {
	let current = options;
	const states = { hover: false, press: false, focus: false, inView: false };
	/** Where each value rests when no layer sets it. */
	const rest = new Map<string, number | string>();
	const last = new Map<string, number | string>();

	function target(): AnimatableValues {
		const layers = [
			current.animate,
			states.inView ? current.inView : undefined,
			states.hover ? current.hover : undefined,
			states.focus ? current.focus : undefined,
			states.press ? current.press : undefined
		];
		const result: AnimatableValues = {};
		for (const layer of layers) if (layer) Object.assign(result, layer);
		return result;
	}

	function update_values() {
		const next = target();
		for (const key of Object.keys(next)) {
			if (!rest.has(key)) rest.set(key, valueOf(node, key));
		}
		const changes: AnimatableValues = {};
		for (const [key, value] of rest) {
			const wanted = next[key] ?? value;
			if (last.get(key) !== wanted) {
				changes[key] = wanted;
				last.set(key, wanted);
			}
		}
		if (Object.keys(changes).length) animate(node, changes, current.transition);
	}

	if (options.initial) {
		writeValues(
			node,
			Object.fromEntries(
				Object.entries(options.initial).filter(([, v]) => typeof v === 'number')
			) as Record<string, number>
		);
		for (const [key, value] of Object.entries(options.initial)) {
			if (value === undefined) continue;
			if (typeof value === 'string') (node as HTMLElement).style.setProperty(key, value);
			rest.set(key, value);
			last.set(key, value);
		}
	}

	const set = (state: keyof typeof states, value: boolean) => {
		if (states[state] === value) return;
		states[state] = value;
		update_values();
	};
	const enter = (event: PointerEvent) => event.pointerType === 'mouse' && set('hover', true);
	const leave = (event: PointerEvent) => event.pointerType === 'mouse' && set('hover', false);
	const release = () => {
		set('press', false);
		window.removeEventListener('pointerup', release);
		window.removeEventListener('pointercancel', release);
	};
	const down = (event: PointerEvent) => {
		if (event.button !== 0 || !current.press) return;
		set('press', true);
		window.addEventListener('pointerup', release);
		window.addEventListener('pointercancel', release);
	};
	const key_down = (event: KeyboardEvent) => {
		if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) set('press', true);
	};
	const key_up = (event: KeyboardEvent) => {
		if (event.key === 'Enter' || event.key === ' ') set('press', false);
	};
	const focus_in = () => set('focus', (node as HTMLElement).matches?.(':focus-visible') ?? true);
	const focus_out = () => {
		set('focus', false);
		set('press', false);
	};

	node.addEventListener('pointerenter', enter as EventListener);
	node.addEventListener('pointerleave', leave as EventListener);
	node.addEventListener('pointerdown', down as EventListener);
	node.addEventListener('keydown', key_down as EventListener);
	node.addEventListener('keyup', key_up as EventListener);
	node.addEventListener('focusin', focus_in);
	node.addEventListener('focusout', focus_out);
	const view = options.inView
		? inView(node, {
				once: true,
				...options.viewport,
				onEnter: () => set('inView', true),
				onLeave: () => set('inView', false)
			})
		: null;

	update_values();

	return {
		update(next: AnimatedOptions = {}) {
			current = next;
			update_values();
		},
		destroy() {
			release();
			view?.destroy();
			node.removeEventListener('pointerenter', enter as EventListener);
			node.removeEventListener('pointerleave', leave as EventListener);
			node.removeEventListener('pointerdown', down as EventListener);
			node.removeEventListener('keydown', key_down as EventListener);
			node.removeEventListener('keyup', key_up as EventListener);
			node.removeEventListener('focusin', focus_in);
			node.removeEventListener('focusout', focus_out);
			stopAnimations(node);
		}
	};
}

// --- draggable ----------------------------------------------------------------------------------

export interface DragInfo {
	x: number;
	y: number;
	/** px/s */
	velocityX: number;
	velocityY: number;
}

export interface DraggableOptions {
	/** `'lock'` follows the first direction the pointer takes. Default `'both'`. */
	axis?: 'x' | 'y' | 'both' | 'lock';
	/**
	 * Where it can go: `'parent'`, an element it must stay inside, or limits of its `x` / `y`
	 * offset in px.
	 */
	bounds?: 'parent' | Element | { left?: number; right?: number; top?: number; bottom?: number };
	/** How far past the bounds it follows the pointer, 0 to 1. Default 0.35. */
	elastic?: number;
	/** Keeps gliding after release, slowing down. Default `true`. */
	momentum?: boolean;
	/** Resting points for `x` / `y`, or a function from where a throw would land to where it lands. */
	snap?:
		| { x?: readonly number[]; y?: readonly number[] }
		| ((point: { x: number; y: number }) => { x: number; y: number });
	/** How far a throw goes and how long it glides; see `inertiaGenerator`. */
	power?: number;
	timeConstant?: number;
	/** Spring back inside the bounds. */
	bounce?: SpringOptions;
	disabled?: boolean;
	onStart?: (info: DragInfo) => void;
	onMove?: (info: DragInfo) => void;
	/** After release; `landed` resolves when the throw stops. */
	onEnd?: (info: DragInfo & { landed: Promise<void> }) => void;
}

const nearest = (points: readonly number[], value: number) =>
	points.reduce((best, p) => (Math.abs(p - value) < Math.abs(best - value) ? p : best), points[0]);

/**
 * Drags the element with the pointer (mouse, touch, pen) through its `x` / `y` values, and throws
 * it on release: it glides, springs back inside its bounds, or lands on the nearest snap point.
 */
export function draggable(node: HTMLElement | SVGElement, options: DraggableOptions = {}) {
	let current = options;
	let pointer = -1;
	let start = { px: 0, py: 0, x: 0, y: 0 };
	let limits = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
	let locked: 'x' | 'y' | null = null;
	let moved = false;
	let samples: Array<{ t: number; x: number; y: number }> = [];
	const style = (node as HTMLElement).style;

	const touch_action = () => {
		const axis = current.axis ?? 'both';
		style.touchAction = current.disabled
			? ''
			: axis === 'x'
				? 'pan-y'
				: axis === 'y'
					? 'pan-x'
					: 'none';
	};
	touch_action();

	function measure_limits() {
		const bounds = current.bounds;
		if (!bounds) return { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
		if (bounds === 'parent' || bounds instanceof Element) {
			const container = bounds === 'parent' ? node.parentElement : bounds;
			if (!container) return { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
			const box = container.getBoundingClientRect();
			const self = node.getBoundingClientRect();
			const x = valueOf(node, 'x');
			const y = valueOf(node, 'y');
			return {
				left: x + box.left - self.left,
				right: x + box.right - self.right,
				top: y + box.top - self.top,
				bottom: y + box.bottom - self.bottom
			};
		}
		return {
			left: bounds.left ?? -Infinity,
			right: bounds.right ?? Infinity,
			top: bounds.top ?? -Infinity,
			bottom: bounds.bottom ?? Infinity
		};
	}

	const elastic = (value: number, min: number, max: number) => {
		const k = current.elastic ?? 0.35;
		if (value < min) return min + (value - min) * k;
		if (value > max) return max + (value - max) * k;
		return value;
	};

	function velocity() {
		const recent = samples.filter((s) => samples[samples.length - 1].t - s.t <= 100);
		const first = recent[0];
		const last = recent[recent.length - 1];
		const dt = first && last ? (last.t - first.t) / 1000 : 0;
		if (dt <= 0) return { vx: 0, vy: 0 };
		return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
	}

	const info = (): DragInfo => {
		const { vx, vy } = samples.length > 1 ? velocity() : { vx: 0, vy: 0 };
		return { x: valueOf(node, 'x'), y: valueOf(node, 'y'), velocityX: vx, velocityY: vy };
	};

	function down(event: PointerEvent) {
		if (current.disabled || event.button !== 0 || pointer !== -1) return;
		pointer = event.pointerId;
		stopAnimations(node, ['x', 'y']);
		start = { px: event.clientX, py: event.clientY, x: valueOf(node, 'x'), y: valueOf(node, 'y') };
		locked = null;
		moved = false;
		samples = [{ t: event.timeStamp, x: event.clientX, y: event.clientY }];
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
		window.addEventListener('pointercancel', up);
	}

	function move(event: PointerEvent) {
		if (event.pointerId !== pointer) return;
		const dx = event.clientX - start.px;
		const dy = event.clientY - start.py;
		if (!moved) {
			if (Math.hypot(dx, dy) < 3) return;
			moved = true;
			limits = measure_limits();
			(node as Element).setPointerCapture?.(pointer);
			node.setAttribute('data-dragging', '');
			style.userSelect = 'none';
			if ((current.axis ?? 'both') === 'lock') locked = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
			current.onStart?.(info());
		}
		samples.push({ t: event.timeStamp, x: event.clientX, y: event.clientY });
		if (samples.length > 20) samples.shift();
		const axis = locked ?? current.axis ?? 'both';
		const values: Record<string, number> = {};
		if (axis !== 'y') values.x = elastic(start.x + dx, limits.left, limits.right);
		if (axis !== 'x') values.y = elastic(start.y + dy, limits.top, limits.bottom);
		writeValues(node, values);
		current.onMove?.(info());
	}

	function up(event: PointerEvent) {
		if (event.pointerId !== pointer) return;
		window.removeEventListener('pointermove', move);
		window.removeEventListener('pointerup', up);
		window.removeEventListener('pointercancel', up);
		pointer = -1;
		if (!moved) return;
		node.removeAttribute('data-dragging');
		style.userSelect = '';
		// a drag is not a click: the click that follows this pointerup (same task) is swallowed
		const swallow = (e: Event) => {
			e.stopPropagation();
			e.preventDefault();
		};
		window.addEventListener('click', swallow, { capture: true, once: true });
		setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
		const end = info();
		const axis = locked ?? current.axis ?? 'both';
		const momentum = current.momentum ?? true;
		const throws: Array<Promise<void>> = [];
		const power = current.power ?? 0.8;
		const snap = current.snap;
		let landing: { x: number; y: number } | null = null;
		if (typeof snap === 'function') {
			landing = snap({
				x: end.x + (momentum ? power * end.velocityX : 0),
				y: end.y + (momentum ? power * end.velocityY : 0)
			});
		}
		for (const key of ['x', 'y'] as const) {
			if ((key === 'x' && axis === 'y') || (key === 'y' && axis === 'x')) continue;
			const from = end[key];
			const speed = momentum ? (key === 'x' ? end.velocityX : end.velocityY) : 0;
			const [min, max] = key === 'x' ? [limits.left, limits.right] : [limits.top, limits.bottom];
			const points = typeof snap === 'object' ? snap[key] : undefined;
			const modify = landing
				? () => landing![key]
				: points?.length
					? (target: number) => nearest(points, target)
					: undefined;
			if (!momentum && !modify && from >= min && from <= max) continue;
			throws.push(
				animateWith(
					node,
					key,
					momentum || modify
						? inertiaGenerator(from, {
								velocity: speed,
								power,
								timeConstant: current.timeConstant,
								min,
								max,
								modifyTarget: modify,
								bounce: current.bounce
							})
						: springGenerator(from, from < min ? min : max, { stiffness: 500, damping: 30 }, 0)
				)
			);
		}
		current.onEnd?.({ ...end, landed: Promise.all(throws).then(() => undefined) });
	}

	node.addEventListener('pointerdown', down as EventListener);

	return {
		update(next: DraggableOptions = {}) {
			current = next;
			touch_action();
		},
		destroy() {
			node.removeEventListener('pointerdown', down as EventListener);
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', up);
			stopAnimations(node, ['x', 'y']);
		}
	};
}
