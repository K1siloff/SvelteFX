// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { createBridge } from '@sveltefx/fivem-bridge';
import VirtualList from '../src/components/VirtualList.svelte';
import VirtualHost from './fixtures/VirtualHost.svelte';
import Dialog from '../src/components/Dialog.svelte';
import Menu from '../src/components/Menu.svelte';
import Notifications from '../src/components/Notifications.svelte';
import Devtools from '../src/components/Devtools.svelte';
import { createNotifications, createState, motionPreference } from '../src/index.js';

// jsdom lacks what Chromium (and FiveM's CEF) provide for bind:clientHeight and transitions.
globalThis.ResizeObserver ??= class {
	observe() {}
	unobserve() {}
	disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.animate ??= function () {
	const animation = {
		onfinish: null as null | (() => void),
		cancel() {},
		finish() {},
		currentTime: 0,
		playState: 'finished'
	};
	queueMicrotask(() => animation.onfinish?.());
	return animation as unknown as Animation;
};
Element.prototype.getAnimations ??= () => [];
/** Lets the outros (finished in a microtask by the `animate` stub above) remove their elements. */
const outros = async () => {
	await new Promise((resolve) => setTimeout(resolve));
	flushSync();
};

const mounted: Array<Record<string, unknown>> = [];
function render<P extends Record<string, unknown>>(component: unknown, props: P) {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const instance = mount(component as never, { target, props }) as Record<string, unknown>;
	mounted.push(instance);
	flushSync();
	return { target, instance };
}

afterEach(() => {
	for (const instance of mounted.splice(0)) unmount(instance);
	document.body.innerHTML = '';
});

const key = (key: string, init: KeyboardEventInit = {}) =>
	new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });

describe('VirtualList', () => {
	const items = Array.from({ length: 5000 }, (_, i) => ({ slot: i, name: `Item ${i}` }));
	const row = createRawSnippet((item: () => { name: string }, index: () => number) => ({
		render: () => `<span data-index="${index()}">${item().name}</span>`
	}));

	it('renders only the rows in view and follows the scroll', () => {
		const { target } = render(VirtualList, {
			items,
			itemHeight: 20,
			height: 100,
			overscan: 2,
			children: row
		});
		const names = () => Array.from(target.querySelectorAll('span'), (s) => s.textContent);
		expect(names()).toHaveLength(7);
		expect(names()[0]).toBe('Item 0');

		const viewport = target.querySelector('.sfx-virtual') as HTMLElement;
		// jsdom has no layout: scrollTop is always 0 unless defined.
		Object.defineProperty(viewport, 'scrollTop', { value: 2000, writable: true });
		viewport.dispatchEvent(new Event('scroll'));
		flushSync();
		// Rows are reused: the raw test snippet is static HTML, so check the row positions.
		const positions = () =>
			Array.from(target.querySelectorAll('[role="listitem"]'), (r) =>
				r.getAttribute('aria-posinset')
			);
		expect(positions()[0]).toBe('99');
		expect(positions()).toHaveLength(9);
		const first = target.querySelector('[role="listitem"]') as HTMLElement;
		expect(first.style.transform).toBe('translateY(1960px)');
		const rows = target.querySelector('[role="list"]') as HTMLElement;
		expect(rows.style.height).toBe('100000px');
		expect(target.querySelector('[role="listitem"]')?.getAttribute('aria-setsize')).toBe('5000');
	});

	it('renders the overlay once, inside the scrolled rows', () => {
		const overlay = createRawSnippet(() => ({
			render: () => `<span class="highlight" style="position: absolute; top: 40px"></span>`
		}));
		const { target } = render(VirtualList, {
			items,
			itemHeight: 20,
			height: 100,
			overlay,
			children: row
		});
		const highlights = target.querySelectorAll('.highlight');
		expect(highlights).toHaveLength(1);
		// a child of the rows container: it scrolls with the rows, not with the viewport
		expect(highlights[0].parentElement?.getAttribute('role')).toBe('list');

		const viewport = target.querySelector('.sfx-virtual') as HTMLElement;
		Object.defineProperty(viewport, 'scrollTop', { value: 2000, writable: true });
		viewport.dispatchEvent(new Event('scroll'));
		flushSync();
		expect(target.querySelectorAll('.highlight')).toHaveLength(1);
	});

	it('scrollToIndex() brings an item into view; key keeps rows with their items', () => {
		const { target, instance } = render(VirtualList, {
			items,
			itemHeight: 20,
			height: 100,
			overscan: 0,
			key: (item: { slot: number }) => item.slot,
			children: row
		});
		(instance.scrollToIndex as (i: number, a: string) => void)(1234, 'start');
		flushSync();
		expect(target.querySelector('span')?.textContent).toBe('Item 1234');
	});

	it('keeps mounted and sticky items, reports its range and the end', () => {
		const ranges: Array<{ start: number; end: number }> = [];
		let ends = 0;
		const { target } = render(VirtualList, {
			items,
			itemHeight: 20,
			height: 100,
			overscan: 0,
			keepMounted: [4000],
			sticky: [0, 50],
			onRangeChange: (range: { start: number; end: number }) => ranges.push(range),
			onEndReached: () => ends++,
			children: row
		});
		const positions = () =>
			Array.from(target.querySelectorAll('[role="listitem"]'), (r) =>
				Number(r.getAttribute('aria-posinset'))
			);
		expect(positions()).toEqual([1, 2, 3, 4, 5, 4001]);
		expect(ranges.at(-1)).toEqual({ start: 0, end: 5 });

		const viewport = target.querySelector('.sfx-virtual') as HTMLElement;
		Object.defineProperty(viewport, 'scrollTop', { value: 1210, writable: true });
		viewport.dispatchEvent(new Event('scroll'));
		flushSync();
		// header 50 is pinned at the top of the view, item 4000 stays mounted
		expect(positions()).toEqual([51, 61, 62, 63, 64, 65, 66, 4001]);
		const pinned = target.querySelector('.sfx-virtual-pinned') as HTMLElement;
		expect(pinned.getAttribute('aria-posinset')).toBe('51');
		expect(pinned.style.transform).toBe('translateY(1210px)');
		expect(ends).toBe(0);

		Object.defineProperty(viewport, 'scrollTop', { value: 99_900, writable: true });
		viewport.dispatchEvent(new Event('scroll'));
		flushSync();
		expect(ends).toBe(1);
	});

	it('keeps the item in view where it was when items are added above it', () => {
		const { target, instance } = render(VirtualHost, {
			initial: items.slice(0, 200),
			itemHeight: 20,
			height: 100,
			overscan: 0,
			key: (item: { slot: number }) => item.slot,
			children: row
		});
		const viewport = target.querySelector('.sfx-virtual') as HTMLElement;
		Object.defineProperty(viewport, 'scrollTop', { value: 1000, writable: true });
		viewport.dispatchEvent(new Event('scroll'));
		flushSync();
		const first = () => target.querySelector('span')?.textContent;
		expect(first()).toBe('Item 50');
		(instance.prepend as (more: unknown[]) => void)(
			Array.from({ length: 10 }, (_, i) => ({ slot: -1 - i, name: `New ${i}` }))
		);
		flushSync();
		expect(viewport.scrollTop).toBe(1200);
		expect(first()).toBe('Item 50');
	});
});

describe('Dialog', () => {
	it('moves the focus in, traps Tab, closes on Escape without closing the NUI and gives the focus back', async () => {
		const opener = document.createElement('button');
		document.body.appendChild(opener);
		opener.focus();

		const target = new EventTarget();
		const fetch = vi.fn();
		const bridge = createBridge({ target, useMocks: true, fetch });
		const visible = bridge.visibility({ initial: true });
		const onclose = vi.fn();
		const body = createRawSnippet(() => ({
			render: () => '<div><button id="first">A</button><button id="last">B</button></div>'
		}));
		const { target: root } = render(Dialog, {
			open: true,
			title: 'Sell car?',
			onclose,
			children: body
		});

		const dialog = root.querySelector('[role="dialog"]') as HTMLElement;
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		expect(dialog.getAttribute('aria-labelledby')).toBe(root.querySelector('h2')?.id);
		expect(document.activeElement?.id).toBe('first');

		(root.querySelector('#last') as HTMLElement).focus();
		const tab = key('Tab');
		document.activeElement!.dispatchEvent(tab);
		expect(tab.defaultPrevented).toBe(true);
		expect(document.activeElement?.id).toBe('first');

		document.activeElement!.dispatchEvent(key('Escape'));
		flushSync();
		expect(onclose).toHaveBeenCalledTimes(1);
		// while it fades out, the dialog takes no clicks and no focus
		const leaving = root.querySelector('[role="dialog"]') as HTMLElement;
		expect(leaving.hasAttribute('inert')).toBe(true);
		expect((leaving.parentElement as HTMLElement).style.pointerEvents).toBe('none');
		await outros();
		expect(root.querySelector('[role="dialog"]')).toBeNull();
		expect(document.activeElement).toBe(opener);
		let open = true;
		visible.subscribe((value) => (open = value))();
		expect(open).toBe(true);
		bridge.dispose();
	});

	it('handles Escape and Tab when the focus left the dialog, and only for the top dialog', () => {
		const target = new EventTarget();
		const bridge = createBridge({ target, useMocks: true, fetch: vi.fn() });
		const visible = bridge.visibility({ initial: true });
		const outer_close = vi.fn();
		const inner_close = vi.fn();
		const body = createRawSnippet(() => ({
			render: () => '<div><button class="in">A</button></div>'
		}));
		render(Dialog, { open: true, label: 'Outer', onclose: outer_close, children: body });
		const { target: inner } = render(Dialog, {
			open: true,
			label: 'Inner',
			onclose: inner_close,
			children: body
		});

		(document.activeElement as HTMLElement).blur(); // e.g. a button disabled while submitting
		const tab = key('Tab');
		document.body.dispatchEvent(tab);
		expect(tab.defaultPrevented).toBe(true);
		expect(inner.contains(document.activeElement)).toBe(true);

		(document.activeElement as HTMLElement).blur();
		document.body.dispatchEvent(key('Escape'));
		flushSync();
		expect(inner_close).toHaveBeenCalledTimes(1);
		expect(outer_close).not.toHaveBeenCalled();
		document.body.dispatchEvent(key('Escape'));
		flushSync();
		expect(outer_close).toHaveBeenCalledTimes(1);
		let open = false;
		visible.subscribe((value) => (open = value))();
		expect(open).toBe(true);
		bridge.dispose();
	});
});

describe('Menu', () => {
	const items = [
		{ id: 'buy', label: 'Buy' },
		{ id: 'sell', label: 'Sell', disabled: true },
		{ id: 'rent', label: 'Rent', description: '1 day' },
		{ id: 'leave', label: 'Leave' }
	];

	it('moves with the keyboard, skips disabled items, wraps and selects', () => {
		const onselect = vi.fn();
		const onback = vi.fn();
		const { target } = render(Menu, { items, title: 'Dealer', onselect, onback });
		const selected = () => target.querySelector('.selected .sfx-menu-label')?.textContent;
		expect(selected()).toBe('Buy');
		window.dispatchEvent(key('ArrowDown'));
		flushSync();
		expect(selected()).toBe('Rent');
		expect(target.querySelector('.selected .sfx-menu-description')?.textContent).toBe('1 day');
		window.dispatchEvent(key('ArrowDown'));
		window.dispatchEvent(key('ArrowDown'));
		flushSync();
		expect(selected()).toBe('Buy');
		window.dispatchEvent(key('ArrowUp'));
		flushSync();
		expect(selected()).toBe('Leave');
		window.dispatchEvent(key('Enter'));
		window.dispatchEvent(key('Backspace'));
		expect(onselect).toHaveBeenCalledWith(items[3], 3);
		expect(onback).toHaveBeenCalledTimes(1);
		expect(target.querySelector('[role="menu"]')?.getAttribute('aria-activedescendant')).toMatch(
			/-3$/
		);
	});

	it('ignores keys typed in a text field and keys already handled', () => {
		const onselect = vi.fn();
		render(Menu, { items, onselect });
		const input = document.createElement('input');
		document.body.appendChild(input);
		input.dispatchEvent(key('Enter'));
		const handled = key('Enter');
		handled.preventDefault();
		window.dispatchEvent(handled);
		expect(onselect).not.toHaveBeenCalled();
	});
});

describe('Notifications', () => {
	it('renders the queue with roles, icons and a dismiss button', () => {
		const notifications = createNotifications({ duration: 0 });
		const { target } = render(Notifications, { notifications });
		notifications.push({ message: 'Saved', type: 'success' });
		notifications.push({ message: 'No fuel', type: 'error', title: 'Vehicle' });
		flushSync();
		const items = target.querySelectorAll('.sfx-notification');
		expect(items).toHaveLength(2);
		expect(items[0].getAttribute('role')).toBe('status');
		expect(items[1].getAttribute('role')).toBe('alert');
		expect(items[1].querySelector('strong')?.textContent).toBe('Vehicle');
		expect(items[0].querySelector('svg path')).not.toBeNull();
		(items[0].querySelector('button') as HTMLButtonElement).click();
		flushSync();
		expect(notifications.current.map((n) => n.message)).toEqual(['No fuel']);
	});

	it('follows the motion preference when a notification leaves', async () => {
		const notifications = createNotifications({ duration: 0 });
		const { target } = render(Notifications, { notifications });
		notifications.push({ message: 'One' });
		notifications.push({ message: 'Two' });
		flushSync();

		// animations on: the notification fades out without taking the pointer, then goes
		motionPreference.set('full');
		notifications.dismiss(notifications.current[0].id);
		flushSync();
		const leaving = target.querySelector('.sfx-notification') as HTMLElement;
		expect(leaving.textContent).toContain('One');
		expect(leaving.hasAttribute('inert')).toBe(true);
		await outros();
		expect(target.querySelectorAll('.sfx-notification')).toHaveLength(1);

		// animations off: it goes at once
		motionPreference.set('none');
		try {
			notifications.dismiss(notifications.current[0].id);
			flushSync();
			expect(target.querySelectorAll('.sfx-notification')).toHaveLength(0);
		} finally {
			motionPreference.set('system');
		}
	});
});

describe('Devtools', () => {
	it('toggles with its key and shows bridge traffic and named states', () => {
		const target = new EventTarget();
		const bridge = createBridge({ target, inspect: true });
		const state = createState({ cash: 10 }, { name: 'wallet', history: 5 });
		const { target: root } = render(Devtools, { bridge });
		expect(root.querySelector('.sfx-devtools')).toBeNull();

		window.dispatchEvent(key('F2'));
		flushSync();
		target.dispatchEvent(new MessageEvent('message', { data: { action: 'hud:speed', data: 88 } }));
		flushSync();
		expect(root.querySelector('.entry .name')?.textContent).toBe('hud:speed');
		expect(root.querySelector('.entry .preview')?.textContent).toBe('88');
		expect(root.textContent).toContain('1 msg/s');

		(root.querySelectorAll('[role="tab"]')[2] as HTMLButtonElement).click();
		flushSync();
		expect(root.querySelector('pre')?.textContent).toContain('"cash": 10');
		state.set({ cash: 25 });
		flushSync();
		expect(root.querySelector('pre')?.textContent).toContain('"cash": 25');
		(root.querySelector('[aria-label="Undo"]') as HTMLButtonElement).click();
		flushSync();
		expect(state.current).toEqual({ cash: 10 });

		// The change log lists every action, newest first, and can go back to any of them.
		state.patch({ cash: 40 });
		flushSync();
		const actions = Array.from(root.querySelectorAll('.changes .action')).map((a) => a.textContent);
		expect(actions).toEqual(['patch', 'undo', 'set', 'seen']);
		const set_row = root.querySelectorAll('.changes li')[2];
		(set_row.querySelector('button') as HTMLButtonElement).click();
		flushSync();
		expect(state.current).toEqual({ cash: 25 });
		expect(root.querySelector('.changes .action')?.textContent).toBe('restore');
		void state.dispose();
		bridge.dispose();
	});
});
