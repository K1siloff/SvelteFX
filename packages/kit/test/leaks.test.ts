// @vitest-environment jsdom
import { createBridge } from '@sveltefx/fivem-bridge';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	clearLeaks,
	installLeakDetection,
	isLeakDetectionInstalled,
	leakReports
} from '../src/index.js';
import Leaky from './fixtures/Leaky.dev.svelte';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const cleanups: Array<() => void> = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
	clearLeaks();
});

function setup() {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const bridge = createBridge({
		target: new EventTarget(),
		useMocks: false,
		fetch: vi.fn() as never
	});
	const detection = installLeakDetection({ bridges: [bridge], interval: 60_000 });
	cleanups.push(() => {
		detection.stop();
		bridge.dispose();
	});
	return { bridge, warn, detection };
}

function open_and_close(props: Record<string, unknown>) {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const app = mount(Leaky, { target, props: props as never });
	flushSync();
	unmount(app);
	target.remove();
}

describe('installLeakDetection', () => {
	it('reports what a destroyed component left behind, where it was created', async () => {
		const test = setup();
		open_and_close({ bridge: test.bridge });
		open_and_close({ bridge: test.bridge }); // opened twice: counted twice
		await wait(60); // the timeouts and a few frames run after the destroy

		const leaks = test.detection.check();
		const summary = leaks
			.map((leak) => `${leak.kind} ${leak.problem} ${leak.detail} x${leak.count}`)
			.sort();
		expect(summary).toEqual([
			"bridge still-active bridge.on('hud:speed') x2",
			expect.stringMatching(/^frame ran-after-destroy requestAnimationFrame x\d+$/),
			'interval still-active setInterval(…, 10) x2',
			'listener still-active keydown listener on window x2',
			'timeout ran-after-destroy setTimeout(…, 20) x2'
		]);
		// one warning per leak, not per occurrence, once its line in the component is known
		await vi.waitFor(() => expect(test.warn).toHaveBeenCalledTimes(5));
		expect(test.warn.mock.calls[0][0]).toContain('[sveltefx] ');
		for (const leak of leakReports.current) {
			expect(leak.component).toBe('Leaky_dev');
			expect(leak.file).toMatch(/Leaky\.dev\.svelte$/);
			expect(leak.source).toMatch(/Leaky\.dev\.svelte:\d+$/);
		}
		const listener = leakReports.current.find((leak) => leak.kind === 'listener')!;
		expect(listener.source).toMatch(/:10$/); // window.addEventListener('keydown', key)
		// the frame loop keeps running and keeps being counted, the others are reported once each time
		const frames = leaks.find((leak) => leak.kind === 'frame')!;
		expect(frames.count).toBeGreaterThan(2);
	});

	it('reports nothing when the component cleans up, nor for timers of libraries it calls', async () => {
		const test = setup();
		open_and_close({ bridge: test.bridge, clean: true });
		await wait(60);
		expect(test.detection.check()).toEqual([]);
		expect(test.warn).not.toHaveBeenCalled();
	});

	it('restores every patched function on stop', () => {
		const before = [
			window.addEventListener,
			setTimeout,
			setInterval,
			requestAnimationFrame,
			clearTimeout,
			clearInterval,
			cancelAnimationFrame
		];
		const bridge = createBridge({
			target: new EventTarget(),
			useMocks: false,
			fetch: vi.fn() as never
		});
		const on = bridge.on;
		const detection = installLeakDetection({ bridges: [bridge] });
		expect(isLeakDetectionInstalled()).toBe(true);
		expect(installLeakDetection()).toBe(detection);
		expect(setTimeout).not.toBe(before[1]);
		detection.stop();
		expect(isLeakDetectionInstalled()).toBe(false);
		expect([
			window.addEventListener,
			setTimeout,
			setInterval,
			requestAnimationFrame,
			clearTimeout,
			clearInterval,
			cancelAnimationFrame
		]).toEqual(before);
		expect(bridge.on).toBe(on);
		bridge.dispose();
	});
});
