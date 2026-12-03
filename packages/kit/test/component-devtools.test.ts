// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import {
	componentProfile,
	componentTree,
	installComponentDevtools,
	refreshComponentTree,
	resetProfile,
	setProfiling
} from '../src/index.js';
import Panel from './fixtures/Panel.dev.svelte';

describe('component DevTools (runtime development hook)', () => {
	it('builds the live component tree and profiles updates', () => {
		installComponentDevtools();
		const target = document.createElement('div');
		document.body.appendChild(target);
		const app = mount(Panel, { target });
		flushSync();
		refreshComponentTree();

		const panel = componentTree.current.find((node) => node.name === 'Panel_dev');
		expect(panel?.file).toMatch(/Panel\.dev\.svelte$/);
		expect(panel?.children.map((child) => child.name)).toEqual(['Counter_dev', 'Counter_dev']);

		setProfiling(true);
		resetProfile();
		const buttons = target.querySelectorAll('button');
		buttons[0].click();
		flushSync();
		buttons[1].click();
		flushSync();
		setProfiling(false);
		const counter = componentProfile.current.components.find((row) => row.name === 'Counter_dev');
		expect(counter?.updates).toBeGreaterThanOrEqual(2);
		expect(counter?.file).toMatch(/Counter\.dev\.svelte$/);
		// why it updated: its `count` state, twice, last to 3 (the counters start at 1 and 2)
		expect(counter?.causes).toEqual([{ label: 'count', count: 2, value: '3' }]);
		expect(componentProfile.current.flushes).toBeGreaterThanOrEqual(2);
		const timeline = componentProfile.current.timeline;
		expect(timeline.length).toBe(componentProfile.current.flushes);
		expect(timeline.every((flush) => flush.duration >= 0)).toBe(true);

		// Destroyed components leave the tree. (Compiled names come from the file: Panel.dev -> Panel_dev.)
		app.hide();
		flushSync();
		refreshComponentTree();
		expect(componentTree.current.find((node) => node.name === 'Panel_dev')?.children).toHaveLength(
			1
		);

		unmount(app);
		refreshComponentTree();
		expect(componentTree.current.find((node) => node.name === 'Panel_dev')).toBeUndefined();
	});
});

describe('runtime hook under HMR', () => {
	it('names a component wrapped by hmr() after the compiled component, not "wrapper"', async () => {
		// The test reproduces what compiled HMR code does: it needs the runtime's own hmr().
		/* eslint-disable svelte/no-svelte-internal */
		// @ts-expect-error the runtime internals ship without type declarations
		const { hmr } = await import('svelte/internal/client');
		/* eslint-enable svelte/no-svelte-internal */
		const { devtools_component } =
			// @ts-expect-error the runtime internals ship without type declarations
			await import('../../svelte/src/internal/client/dev/sveltefx-devtools.js');
		const { default: Counter } = await import('./fixtures/Counter.dev.svelte');
		const global = globalThis as Record<string, unknown>;
		const previous = global.__SVELTEFX_DEVTOOLS__;
		const seen: Array<{ name: string; file: string | null }> = [];
		global.__SVELTEFX_DEVTOOLS__ = {
			component: (info: { name: string; file: string | null }) => seen.push(info)
		};
		try {
			const wrapper = hmr(Counter as never);
			expect((wrapper as { name: string }).name).toBe('wrapper');
			devtools_component({ p: null, r: null } as never, wrapper);
		} finally {
			global.__SVELTEFX_DEVTOOLS__ = previous;
		}
		expect(seen.map((info) => info.name)).toEqual(['Counter_dev']);
		expect(seen[0].file).toMatch(/Counter\.dev\.svelte$/);
	});
});
