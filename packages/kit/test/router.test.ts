// @vitest-environment jsdom
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, tick, unmount, type Component } from 'svelte';
import { createBridge } from '@sveltefx/fivem-bridge';
import RouterView from '../src/components/RouterView.svelte';
import { createRouter, link, type RouteParams } from '../src/index.js';

import Home from './fixtures/Home.svelte';
import Inventory from './fixtures/Inventory.svelte';
import Slot from './fixtures/Slot.svelte';

const NotFound = Home;

describe('createRouter', () => {
	it('matches static, parameter, wildcard and fallback routes with queries', () => {
		const router = createRouter({
			routes: {
				'/': Home,
				'/inventory': Inventory,
				'/inventory/:slot': Slot,
				'/inventory/new': Inventory,
				'/docs/*rest': Home,
				'*': NotFound
			}
		});
		expect(router.match('/inventory/new')?.pattern).toBe('/inventory/new');
		expect(router.match('/inventory/12?tab=info')).toMatchObject({
			pattern: '/inventory/:slot',
			params: { slot: '12' },
			query: { tab: 'info' }
		});
		expect(router.match('/docs/a/b')?.params).toEqual({ rest: 'a/b' });
		expect(router.match('/nowhere')?.pattern).toBe('*');
		expect(router.match('/inventory/a%20b')?.params.slot).toBe('a b');
	});

	it('builds typed paths', () => {
		const router = createRouter({
			routes: { '/': Home, '/garage/:id/:part': Slot }
		});
		expectTypeOf<RouteParams<'/garage/:id/:part'>>().toEqualTypeOf<
			{ id: string } & { part: string }
		>();
		expect(router.path('/garage/:id/:part', { id: 4, part: 'wheel 1' }, { tab: 2 })).toBe(
			'/garage/4/wheel%201?tab=2'
		);
		// @ts-expect-error missing parameter
		expect(() => router.path('/garage/:id/:part', { id: 4 })).toThrow('missing parameter "part"');
	});

	it('keeps a history for back and forward', async () => {
		const router = createRouter({
			routes: { '/': Home, '/a': Inventory, '/b': Slot }
		});
		await router.navigate('/a');
		await router.navigate('/b');
		expect(router.history.current).toEqual({ back: 2, forward: 0 });
		await router.back();
		expect(router.current.path).toBe('/a');
		await router.forward();
		expect(router.current.path).toBe('/b');
		await router.back();
		// Like the browser, replacing the current entry keeps the forward entries.
		await router.navigate('/', { replace: true });
		expect(router.history.current).toEqual({ back: 1, forward: 1 });
		await router.back();
		await router.back(); // nothing left
		expect(router.current.path).toBe('/');
	});

	it('runs guards: refuse, redirect, and newer navigations win', async () => {
		let logged_in = false;
		const router = createRouter({
			routes: {
				'/': Home,
				'/login': Inventory,
				'/bank': {
					component: Slot,
					guard: () => (logged_in ? true : '/login')
				},
				'/locked': { component: Slot, guard: () => false },
				'/slow': {
					component: Slot,
					guard: () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 10))
				}
			}
		});
		expect(await router.navigate('/locked')).toBe(false);
		expect(router.current.path).toBe('/');
		await router.navigate('/bank');
		expect(router.current.path).toBe('/login');
		logged_in = true;
		await router.navigate('/bank');
		expect(router.current.path).toBe('/bank');
		const slow = router.navigate('/slow');
		await router.navigate('/');
		expect(await slow).toBe(false);
		expect(router.current.path).toBe('/');
	});

	it('navigates when Lua asks', () => {
		const target = new EventTarget();
		const bridge = createBridge({ target });
		const router = createRouter({
			routes: { '/': Home, '/garage': Inventory }
		});
		router.listen(bridge, 'router:navigate');
		target.dispatchEvent(
			new MessageEvent('message', {
				data: { action: 'router:navigate', data: '/garage' }
			})
		);
		return vi.waitFor(() => expect(router.current.path).toBe('/garage'));
	});
});

describe('RouterView', () => {
	const mounted: Array<Record<string, unknown>> = [];
	afterEach(() => {
		for (const instance of mounted.splice(0)) unmount(instance);
		document.body.innerHTML = '';
	});

	it('renders the current page, lazy pages with a loading snippet, and links', async () => {
		let release!: () => void;
		const router = createRouter({
			routes: {
				'/': Home,
				'/inventory/:slot': Slot,
				'/garage': {
					load: () =>
						new Promise<{ default: Component<any> }>((resolve) => {
							release = () => resolve({ default: Inventory });
						})
				}
			}
		});
		const target = document.createElement('div');
		document.body.appendChild(target);
		const loading = createRawSnippet(() => ({
			render: () => '<p class="loading">Loading</p>'
		}));
		mounted.push(
			mount(RouterView as never, {
				target,
				props: { router, loading }
			}) as never
		);
		flushSync();
		expect(target.querySelector('[data-page]')?.textContent).toBe('home {}');

		const anchor = document.createElement('a');
		anchor.href = '/inventory/7';
		anchor.setAttribute('href', '/inventory/7');
		document.body.appendChild(anchor);
		link(anchor, router);
		anchor.click();
		await vi.waitFor(() => expect(router.current.path).toBe('/inventory/7'));
		flushSync();
		expect(target.querySelector('[data-page]')?.textContent).toBe('slot {"slot":"7"}');

		await router.navigate('/garage');
		flushSync();
		expect(target.querySelector('.loading')).not.toBeNull();
		release();
		await vi.waitFor(() => {
			flushSync();
			expect(target.querySelector('[data-page]')?.textContent).toBe('inventory {}');
		});
		await tick();
	});
});
