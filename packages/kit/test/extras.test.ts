// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import RouterView from '../src/components/RouterView.svelte';
import { createResource, createRouter } from '../src/index.js';
import KeepAliveHost from './fixtures/KeepAliveHost.svelte';
import PortalHost from './fixtures/PortalHost.svelte';
import BoundaryHost from './fixtures/BoundaryHost.svelte';
import Counter from './fixtures/Counter.dev.svelte';
import Home from './fixtures/Home.svelte';

const mounted: Array<Record<string, unknown>> = [];
function render(component: unknown, props: Record<string, unknown> = {}) {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const instance = mount(component as never, { target, props }) as Record<string, any>;
	mounted.push(instance);
	flushSync();
	return { target, instance };
}

afterEach(() => {
	for (const instance of mounted.splice(0)) unmount(instance);
	document.body.innerHTML = '';
});

const click = (element: Element | null | undefined) => {
	(element as HTMLElement).click();
	flushSync();
};

describe('KeepAlive', () => {
	it('keeps the state of hidden keys and drops the least recently shown past max', () => {
		const { target, instance } = render(KeepAliveHost);
		const button = (key: string) => target.querySelector(`[data-tab="${key}"] button`);
		click(button('a'));
		click(button('a'));
		instance.show('b');
		flushSync();
		expect(target.querySelector('[data-key="a"]')?.hasAttribute('hidden')).toBe(true);
		expect(button('b')?.textContent).toBe('0');
		instance.show('a');
		flushSync();
		expect(button('a')?.textContent).toBe('2');
		expect(target.querySelector('[data-key="b"]')?.hasAttribute('hidden')).toBe(true);

		// max 2: showing c drops b (least recently shown), a stays
		instance.show('c');
		flushSync();
		expect(target.querySelector('[data-key="b"]')).toBeNull();
		instance.show('a');
		flushSync();
		expect(button('a')?.textContent).toBe('2');
	});
});

describe('Portal', () => {
	it('renders in the target with contexts and reactivity, and leaves with the Portal', async () => {
		const outside = document.createElement('div');
		document.body.appendChild(outside);
		const { target, instance } = render(PortalHost, { target: outside });
		expect(target.querySelector('[data-portal]')).toBeNull();
		expect(outside.querySelector('[data-portal]')?.textContent).toBe('0');
		expect(outside.querySelector('[data-context]')?.textContent).toBe('from context');
		instance.bump();
		flushSync();
		expect(outside.querySelector('[data-portal]')?.textContent).toBe('1');
		instance.toggle();
		flushSync();
		await vi.waitFor(() => expect(outside.querySelector('[data-portal]')).toBeNull());
		expect(target.querySelector('[data-host]')).not.toBeNull();
	});
});

describe('RouterView keep', () => {
	it('keeps listed pages mounted and remounts the others', async () => {
		const router = createRouter({ routes: { '/': Home, '/a': Counter, '/b': Counter } });
		const { target } = render(RouterView, { router, keep: ['/a'] });
		await router.navigate('/a');
		flushSync();
		click(target.querySelector('[data-route="/a"] button'));
		expect(target.querySelector('[data-route="/a"] button')?.textContent).toBe('1');

		await router.navigate('/b');
		flushSync();
		expect(target.querySelector('[data-route="/a"]')?.hasAttribute('hidden')).toBe(true);
		const b = () =>
			Array.from(target.querySelectorAll('button')).find((x) => !x.closest('[data-route]'));
		click(b());
		expect(b()?.textContent).toBe('1');

		await router.navigate('/a');
		flushSync();
		expect(target.querySelector('[data-route="/a"]')?.hasAttribute('hidden')).toBe(false);
		expect(target.querySelector('[data-route="/a"] button')?.textContent).toBe('1');

		await router.navigate('/b');
		flushSync();
		expect(b()?.textContent).toBe('0');
	});
});

describe('resource.optimistic', () => {
	it('shows the update at once, commits on success and rolls back on failure', async () => {
		const resource = createResource(async () => [1, 2, 3]);
		await resource.load();

		let finish!: (value: number) => void;
		const done = resource.optimistic(
			(items) => [...(items ?? []), 4],
			() => new Promise<number>((resolve) => (finish = resolve)),
			{ commit: (id, items) => items.map((item) => (item === 4 ? id : item)) }
		);
		expect(resource.current.data).toEqual([1, 2, 3, 4]);
		finish(40);
		await expect(done).resolves.toBe(40);
		expect(resource.current.data).toEqual([1, 2, 3, 40]);

		await expect(
			resource.optimistic([], () => Promise.reject(new Error('refused')))
		).rejects.toThrow('refused');
		expect(resource.current.data).toEqual([1, 2, 3, 40]);
		expect(resource.current.status).toBe('success');
	});

	it('commits on the current data, keeping changes made during the call', async () => {
		const resource = createResource(async () => ['a']);
		await resource.load();
		let finish!: (value: string) => void;
		const pending = 'b (sending)';
		const done = resource.optimistic(
			(list) => [...(list ?? []), pending],
			() => new Promise<string>((resolve) => (finish = resolve)),
			{ commit: (sent, list) => list.map((item) => (item === pending ? sent : item)) }
		);
		resource.mutate((list) => [...(list ?? []), 'reply']);
		finish('b');
		await done;
		expect(resource.current.data).toEqual(['a', 'b', 'reply']);
	});

	it('reloads instead of restoring when the data changed meanwhile', async () => {
		let server = [1];
		const fetcher = vi.fn(async () => server);
		const resource = createResource(fetcher);
		await resource.load();
		let fail!: (error: Error) => void;
		const done = resource.optimistic([], () => new Promise<void>((_, reject) => (fail = reject)));
		resource.mutate([9]);
		server = [2];
		fail(new Error('refused'));
		await expect(done).rejects.toThrow('refused');
		await vi.waitFor(() => expect(resource.current.data).toEqual([2]));
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
});

describe('ErrorBoundary', () => {
	it('shows a fallback, reports the error through the bridge and retries', () => {
		const bridge = { reportError: vi.fn() };
		const screen = { broken: true };
		const { target } = render(BoundaryHost, { bridge, screen });

		const alert = target.querySelector('[role="alert"]');
		expect(alert?.textContent).toContain('Bank stopped working');
		expect(alert?.textContent).not.toContain('balance is undefined'); // details off
		expect(bridge.reportError).toHaveBeenCalledTimes(1);
		const [error, context] = bridge.reportError.mock.calls[0];
		expect((error as Error).message).toBe('balance is undefined');
		expect(context).toEqual({ kind: 'component', name: 'Bank' });

		screen.broken = false;
		click(target.querySelector('[role="alert"] button'));
		expect(target.querySelector('[data-ok]')?.textContent).toBe('Balance: 100');
		expect(target.querySelector('[role="alert"]')).toBeNull();
	});

	it('shows the message with details, or a custom fallback', () => {
		const { target } = render(BoundaryHost, { screen: { broken: true }, details: true });
		expect(target.querySelector('.sfx-error-details')?.textContent).toBe(
			'Error: balance is undefined'
		);

		const fallback = createRawSnippet((error: () => unknown) => ({
			render: () => `<p data-fallback>${(error() as Error).message}</p>`
		}));
		const custom = render(BoundaryHost, { screen: { broken: true }, fallback });
		expect(custom.target.querySelector('[data-fallback]')?.textContent).toBe(
			'balance is undefined'
		);
	});
});
