// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	animate,
	animated,
	draggable,
	inertiaGenerator,
	layout,
	motionPreference,
	springDuration,
	springEasing,
	springGenerator,
	stagger,
	updateLayout,
	valueOf,
	velocityOf
} from '../src/index.js';

/** requestAnimationFrame driven by hand: `advance(ms)` runs the frames of that time. */
let time = 0;
let callbacks: Array<(t: number) => void> = [];
function advance(ms: number, step = 16) {
	for (let elapsed = 0; elapsed < ms; elapsed += step) {
		time += step;
		const run = callbacks;
		callbacks = [];
		for (const callback of run) callback(time);
	}
}

beforeEach(() => {
	time = 0;
	callbacks = [];
	vi.stubGlobal('requestAnimationFrame', (callback: (t: number) => void) => {
		callbacks.push(callback);
		return callbacks.length;
	});
	vi.stubGlobal('cancelAnimationFrame', () => {});
	vi.spyOn(performance, 'now').mockImplementation(() => time);
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
});

afterEach(() => {
	// let every animation of the test end, so the shared frame loop is idle for the next one
	advance(20_000, 100);
	motionPreference.set('system');
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

const element = () => document.body.appendChild(document.createElement('div'));

describe('springs', () => {
	it('start where asked, at the speed asked, and settle on the target', () => {
		for (const options of [
			{ stiffness: 170, damping: 8 }, // bounces
			{ stiffness: 100, damping: 20 }, // critically damped
			{ stiffness: 100, damping: 60 } // overdamped
		]) {
			const spring = springGenerator(10, 110, options, 250);
			expect(spring(0).value).toBeCloseTo(10, 5);
			expect(spring(0).velocity).toBeCloseTo(250, 0);
			const end = spring(10_000);
			expect(end).toEqual({ value: 110, velocity: 0, done: true });
		}
		// the bouncing one goes past the target, the others do not
		const values = (options: object) =>
			Array.from({ length: 200 }, (_, i) => springGenerator(0, 100, options)(i * 10).value);
		expect(Math.max(...values({ stiffness: 170, damping: 8 }))).toBeGreaterThan(100);
		expect(Math.max(...values({ stiffness: 100, damping: 60 }))).toBeLessThanOrEqual(100);
	});

	it('take a duration and a bounce instead', () => {
		const soft = springDuration({ duration: 300, bounce: 0 });
		const long = springDuration({ duration: 900, bounce: 0 });
		expect(long).toBeGreaterThan(soft * 2);
		const { easing, duration } = springEasing({ duration: 400, bounce: 0.5 });
		expect(duration).toBeGreaterThan(400);
		expect(easing(0)).toBeCloseTo(0, 5);
		expect(easing(1)).toBe(1);
		const samples = Array.from({ length: 100 }, (_, i) => easing(i / 100));
		expect(Math.max(...samples)).toBeGreaterThan(1);
	});

	it('throws glide, land on snap points and spring back inside bounds', () => {
		const glide = inertiaGenerator(0, { velocity: 1000 });
		expect(glide(10_000)).toEqual({ value: 800, velocity: 0, done: true });

		const snapped = inertiaGenerator(0, {
			velocity: 400,
			modifyTarget: (target) => Math.round(target / 100) * 100
		});
		expect(snapped(10_000).value).toBe(300);

		const bounded = inertiaGenerator(0, { velocity: 3000, max: 500 });
		let peak = 0;
		for (let ms = 0; ms < 3000; ms += 5) peak = Math.max(peak, bounded(ms).value);
		expect(peak).toBeGreaterThan(500);
		expect(bounded(10_000).value).toBe(500);
	});
});

describe('animate', () => {
	it('writes transform and opacity frame by frame and resolves at the end', async () => {
		const node = element();
		let finished = false;
		const controls = animate(
			node,
			{ x: 100, scale: 2, opacity: 0.5 },
			{ type: 'tween', duration: 200 }
		);
		void controls.finished.then(() => (finished = true));
		advance(96);
		const x = valueOf(node, 'x');
		expect(x).toBeGreaterThan(0);
		expect(x).toBeLessThan(100);
		expect(node.style.transform).toMatch(
			/^translate3d\([\d.]+px, 0px, 0\) scale\([\d.]+, [\d.]+\)$/
		);
		advance(200);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(node.style.transform).toBe('translate3d(100px, 0px, 0) scale(2, 2)');
		expect(node.style.opacity).toBe('0.5');
		expect(finished).toBe(true);
	});

	it('continues from where a value is, at its speed, when interrupted', () => {
		const node = element();
		animate(node, { x: 300 }, { stiffness: 120, damping: 14 });
		advance(160);
		const x = valueOf(node, 'x');
		const speed = velocityOf(node, 'x');
		expect(speed).toBeGreaterThan(100);
		// new target behind: no jump, and the value keeps going forward for a while
		animate(node, { x: 0 }, { stiffness: 120, damping: 14 });
		advance(16);
		expect(valueOf(node, 'x')).toBeGreaterThan(x);
		expect(Math.abs(valueOf(node, 'x') - x)).toBeLessThan(speed * 0.05);
	});

	it('animates colors and follows the motion preference', () => {
		const node = element();
		node.style.backgroundColor = 'rgb(0, 0, 0)';
		animate(node, { backgroundColor: '#ffffff' }, { type: 'tween', duration: 100 });
		advance(48);
		expect(node.style.backgroundColor).toMatch(/^rgba?\((\d+), \1, \1/);
		advance(100);
		expect(node.style.backgroundColor).toBe('rgb(255, 255, 255)');

		motionPreference.set('reduced');
		animate(node, { x: 50, opacity: 0 }, { type: 'tween', duration: 100 });
		expect(valueOf(node, 'x')).toBe(50); // movement jumps
		expect(node.style.opacity).not.toBe('0'); // opacity still fades
		motionPreference.set('none');
		animate(node, { opacity: 0.25 });
		expect(node.style.opacity).toBe('0.25');
	});

	it('stagger gives delays from an index', () => {
		expect([0, 1, 2].map((i) => stagger(50)(i))).toEqual([0, 50, 100]);
		expect([0, 1, 2, 3, 4].map((i) => stagger(10, { from: 'center' })(i, 5))).toEqual([
			20, 10, 0, 10, 20
		]);
	});
});

describe('animated', () => {
	it('layers hover and press over animate, and goes back when they end', () => {
		const node = element();
		const action = animated(node, {
			initial: { opacity: 0 },
			animate: { opacity: 1 },
			hover: { scale: 1.1 },
			press: { scale: 0.9 },
			transition: { type: 'tween', duration: 50 }
		});
		advance(100);
		expect(node.style.opacity).toBe('1');
		const pointer = (type: string) =>
			Object.assign(new Event(type, { bubbles: true }), { pointerType: 'mouse', button: 0 });
		node.dispatchEvent(pointer('pointerenter'));
		advance(100);
		expect(valueOf(node, 'scale')).toBe(1.1);
		node.dispatchEvent(pointer('pointerdown'));
		advance(100);
		expect(valueOf(node, 'scale')).toBe(0.9);
		window.dispatchEvent(pointer('pointerup'));
		advance(100);
		expect(valueOf(node, 'scale')).toBe(1.1);
		node.dispatchEvent(pointer('pointerleave'));
		advance(100);
		expect(valueOf(node, 'scale')).toBe(1);
		action.update({ animate: { opacity: 0.3 }, transition: { type: 'tween', duration: 50 } });
		advance(100);
		expect(node.style.opacity).toBe('0.3');
		action.destroy();
	});
});

describe('draggable', () => {
	const pointer = (type: string, x: number, y: number) => {
		const event = new Event(type, { bubbles: true });
		const fields = { pointerId: 1, button: 0, clientX: x, clientY: y, timeStamp: time };
		for (const [key, value] of Object.entries(fields)) {
			Object.defineProperty(event, key, { value });
		}
		return event;
	};

	it('follows the pointer within its bounds, elastic past them, and throws', async () => {
		const node = element();
		let landed: Promise<void> | undefined;
		const action = draggable(node, {
			axis: 'x',
			bounds: { left: 0, right: 200 },
			elastic: 0.5,
			onEnd: (info) => (landed = info.landed)
		});
		expect(node.style.touchAction).toBe('pan-y');
		node.dispatchEvent(pointer('pointerdown', 0, 0));
		window.dispatchEvent(pointer('pointermove', 50, 30));
		expect(valueOf(node, 'x')).toBe(50);
		expect(valueOf(node, 'y')).toBe(0);
		expect(node.hasAttribute('data-dragging')).toBe(true);
		time += 16;
		window.dispatchEvent(pointer('pointermove', 300, 0));
		expect(valueOf(node, 'x')).toBe(250); // 200 + 100 × 0.5
		time += 16;
		window.dispatchEvent(pointer('pointerup', 300, 0));
		advance(3000);
		await landed;
		expect(valueOf(node, 'x')).toBe(200);
		action.destroy();
	});

	it('lands on the nearest snap point', async () => {
		const node = element();
		let landed: Promise<void> | undefined;
		draggable(node, { snap: { x: [0, 100, 200] }, axis: 'x', onEnd: (i) => (landed = i.landed) });
		node.dispatchEvent(pointer('pointerdown', 0, 0));
		window.dispatchEvent(pointer('pointermove', 60, 0));
		time += 500; // slow release: no throw
		window.dispatchEvent(pointer('pointermove', 61, 0));
		window.dispatchEvent(pointer('pointerup', 61, 0));
		advance(3000);
		await landed;
		expect(valueOf(node, 'x')).toBe(100);
	});
});

describe('layout', () => {
	it('draws the element where it was, then springs to its new place', async () => {
		const node = element();
		let box = { left: 0, top: 0, width: 100, height: 50 };
		node.getBoundingClientRect = () =>
			({ ...box, right: box.left + box.width, bottom: box.top + box.height }) as DOMRect;
		const action = layout(node);
		box = { left: 0, top: 200, width: 100, height: 50 };
		updateLayout();
		expect(valueOf(node, 'layoutY')).toBe(-200);
		expect(node.style.transform).toBe('translate3d(0px, -200px, 0)');
		advance(2000);
		expect(valueOf(node, 'layoutY')).toBe(0);

		// size mode: scales from the old size around the center
		box = { left: 0, top: 200, width: 200, height: 100 };
		updateLayout();
		expect(valueOf(node, 'layoutScaleX')).toBe(0.5);
		expect(valueOf(node, 'layoutX')).toBe(-50);
		action.destroy();
	});

	it('hands over between elements with the same id', () => {
		const first = element();
		first.getBoundingClientRect = () =>
			({ left: 10, top: 10, width: 40, height: 4, right: 50, bottom: 14 }) as DOMRect;
		const a = layout(first, { id: 'underline' });
		a.destroy();
		first.remove();
		const second = element();
		second.getBoundingClientRect = () =>
			({ left: 110, top: 10, width: 80, height: 4, right: 190, bottom: 14 }) as DOMRect;
		layout(second, { id: 'underline' });
		expect(valueOf(second, 'layoutScaleX')).toBe(0.5);
		expect(valueOf(second, 'layoutX')).toBe(30 - 150);
	});
});
