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
		expect(componentProfile.current.flushes).toBeGreaterThanOrEqual(2);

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
