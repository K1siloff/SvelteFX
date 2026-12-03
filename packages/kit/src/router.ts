import type { Bridge, BridgeContract, EventName } from '@sveltefx/fivem-bridge';
import type { Component } from 'svelte';
import { create_store, type ReadableValue } from './store.js';

/** `{ slot: string }` for `'/inventory/:slot'`. */
export type RouteParams<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
	? { [K in Name]: string } & RouteParams<`/${Rest}`>
	: P extends `${string}:${infer Name}`
		? { [K in Name]: string }
		: Record<never, never>;

export type RouteComponent = Component<any>;

export interface RouteDefinition {
	/** The page. */
	component?: RouteComponent;
	/** Or a page loaded on first visit: `load: () => import('./Garage.svelte')`. */
	load?: () => Promise<{ default: RouteComponent }>;
	/** Runs before entering: `false` cancels, a path redirects. */
	guard?: (to: RouteMatch, from: RouteMatch | null) => boolean | string | Promise<boolean | string>;
	/** Free data for the page (title, icon...). */
	meta?: Record<string, unknown>;
}

export interface RouteMatch {
	/** Path with its query: `/inventory/3?tab=info`. */
	readonly path: string;
	/** Pattern of the matched route: `/inventory/:slot`, or `'*'`. */
	readonly pattern: string;
	readonly params: Readonly<Record<string, string>>;
	readonly query: Readonly<Record<string, string>>;
	readonly route: RouteDefinition;
}

export interface RouterOptions<R extends Record<string, RouteComponent | RouteDefinition>> {
	/** Patterns: `/`, `/garage`, `/inventory/:slot`, `/docs/*rest`, and `'*'` for anything else. */
	routes: R;
	initial?: string;
	/** Entries kept for `back()`. Default `50`. */
	history?: number;
	onError?: (error: unknown) => void;
}

export interface NavigateOptions {
	/** Replace the current entry instead of adding one. */
	replace?: boolean;
}

export interface Router<
	R extends Record<string, RouteComponent | RouteDefinition>
> extends ReadableValue<RouteMatch> {
	/** Goes to `path`. Resolves to `false` when a guard refused or no route matched. */
	navigate(path: string, options?: NavigateOptions): Promise<boolean>;
	back(): Promise<boolean>;
	forward(): Promise<boolean>;
	/** Builds a path from a pattern, typed: `path('/inventory/:slot', { slot: 3 })`. */
	path<P extends keyof R & string>(
		pattern: P,
		params: { [K in keyof RouteParams<P>]: string | number },
		query?: Record<string, string | number>
	): string;
	match(path: string): RouteMatch | null;
	/** Number of entries `back()` and `forward()` can move through. */
	readonly history: ReadableValue<{ back: number; forward: number }>;
	/** Navigates when Lua sends a path: `SvelteFX.send("router:navigate", "/garage")`. */
	listen<C extends BridgeContract>(bridge: Bridge<C>, name: EventName<C>): () => void;
}

interface Compiled {
	pattern: string;
	regex: RegExp;
	keys: string[];
	wildcard: boolean;
	route: RouteDefinition;
}

const is_definition = (value: RouteComponent | RouteDefinition): value is RouteDefinition =>
	typeof value === 'object' && value !== null && ('component' in value || 'load' in value);

function compile(pattern: string, route: RouteDefinition): Compiled {
	const keys: string[] = [];
	const source = pattern
		.split('/')
		.map((segment) => {
			if (segment.startsWith(':')) {
				keys.push(segment.slice(1));
				return '([^/]+)';
			}
			if (segment.startsWith('*') && segment.length > 1) {
				keys.push(segment.slice(1));
				return '(.*)';
			}
			return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		})
		.join('/');
	return {
		pattern,
		regex: new RegExp(`^${source}/?$`),
		keys,
		wildcard: pattern.includes('/*'),
		route
	};
}

function split(path: string): {
	pathname: string;
	query: Record<string, string>;
} {
	const index = path.indexOf('?');
	const pathname = index === -1 ? path : path.slice(0, index);
	const query: Record<string, string> = {};
	if (index !== -1) {
		for (const [key, value] of new URLSearchParams(path.slice(index + 1))) query[key] = value;
	}
	return {
		pathname: pathname.startsWith('/') ? pathname : `/${pathname}`,
		query
	};
}

/**
 * Router for NUI pages: paths in memory (no URL, no browser history, the page is never
 * reloaded), typed params, guards and redirects, lazy pages, back/forward, navigation from Lua.
 * Render it with `RouterView.svelte`.
 */
export function createRouter<R extends Record<string, RouteComponent | RouteDefinition>>(
	options: RouterOptions<R>
): Router<R> {
	const compiled: Compiled[] = [];
	let fallback: Compiled | null = null;
	for (const [pattern, value] of Object.entries(options.routes)) {
		const route = is_definition(value) ? value : { component: value };
		if (pattern === '*') fallback = { pattern, regex: /^/, keys: [], wildcard: true, route };
		else compiled.push(compile(pattern, route));
	}
	// Static routes first, then fewer parameters, wildcards last.
	const rank = (entry: Compiled) => entry.keys.length + (entry.wildcard ? 100 : 0);
	compiled.sort((a, b) => rank(a) - rank(b));

	const limit = Math.max(1, options.history ?? 50);
	const on_error =
		options.onError ??
		((error: unknown) => {
			// eslint-disable-next-line no-console
			console.error('[sveltefx/kit] router', error);
		});

	function match(path: string): RouteMatch | null {
		const { pathname, query } = split(path);
		for (const entry of compiled) {
			const found = entry.regex.exec(pathname);
			if (!found) continue;
			const params: Record<string, string> = {};
			entry.keys.forEach((key, i) => (params[key] = decodeURIComponent(found[i + 1])));
			return {
				path,
				pattern: entry.pattern,
				params,
				query,
				route: entry.route
			};
		}
		return fallback ? { path, pattern: '*', params: {}, query, route: fallback.route } : null;
	}

	const initial = match(options.initial ?? '/');
	if (initial === null) throw new Error(`createRouter: no route matches ${options.initial ?? '/'}`);
	const current = create_store<RouteMatch>(initial);
	const back_stack: string[] = [];
	let forward_stack: string[] = [];
	const counts = create_store(
		{ back: 0, forward: 0 },
		(a, b) => a.back === b.back && a.forward === b.forward
	);
	const sync_counts = () => counts.set({ back: back_stack.length, forward: forward_stack.length });
	let navigation = 0;

	async function go(
		path: string,
		kind: 'push' | 'replace' | 'back' | 'forward',
		redirects = 0
	): Promise<boolean> {
		const id = ++navigation;
		const target = match(path);
		if (target === null) {
			on_error(new Error(`no route matches ${path}`));
			return false;
		}
		const from = current.current;
		if (target.route.guard) {
			let verdict: boolean | string;
			try {
				verdict = await target.route.guard(target, from);
			} catch (error) {
				on_error(error);
				return false;
			}
			// A newer navigation started while the guard ran: it wins.
			if (id !== navigation) return false;
			if (verdict === false) return false;
			if (typeof verdict === 'string') {
				if (redirects >= 10) {
					on_error(new Error(`too many redirects from ${path}`));
					return false;
				}
				return go(verdict, kind === 'push' ? 'push' : 'replace', redirects + 1);
			}
		}
		if (kind === 'push') {
			back_stack.push(from.path);
			if (back_stack.length > limit) back_stack.shift();
			forward_stack = [];
		} else if (kind === 'back') {
			back_stack.pop();
			forward_stack.push(from.path);
		} else if (kind === 'forward') {
			forward_stack.pop();
			back_stack.push(from.path);
		}
		current.set(target);
		sync_counts();
		return true;
	}

	return {
		subscribe: current.subscribe,
		get current() {
			return current.current;
		},
		navigate: (path, navigate_options = {}) =>
			go(path, navigate_options.replace ? 'replace' : 'push'),
		back() {
			const path = back_stack.at(-1);
			return path === undefined ? Promise.resolve(false) : go(path, 'back');
		},
		forward() {
			const path = forward_stack.at(-1);
			return path === undefined ? Promise.resolve(false) : go(path, 'forward');
		},
		path(pattern, params, query) {
			let result = pattern.replace(/[:*](\w+)/g, (_, key: string) => {
				const value = (params as Record<string, string | number>)[key];
				if (value === undefined) throw new Error(`path(): missing parameter "${key}"`);
				return pattern.includes(`*${key}`) ? String(value) : encodeURIComponent(String(value));
			});
			if (query && Object.keys(query).length > 0) {
				result += `?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`;
			}
			return result;
		},
		match,
		history: {
			subscribe: counts.subscribe,
			get current() {
				return counts.current;
			}
		},
		listen(bridge, name) {
			return bridge.on(name, (data: unknown) => {
				const path = typeof data === 'string' ? data : (data as { path?: unknown } | null)?.path;
				if (typeof path !== 'string') return;
				const replace = (data as { replace?: unknown } | null)?.replace === true;
				void go(path, replace ? 'replace' : 'push');
			});
		}
	};
}

/**
 * Svelte action for links: `<a href="/garage" use:link={router}>`. Navigates in the router
 * instead of loading a URL (which would break the NUI page).
 */
export function link(node: HTMLAnchorElement, router: Router<any>) {
	let current_router = router;
	const on_click = (event: MouseEvent) => {
		if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
		const href = node.getAttribute('href');
		if (!href || /^[a-z]+:/i.test(href)) return;
		event.preventDefault();
		void current_router.navigate(href);
	};
	node.addEventListener('click', on_click);
	return {
		update(next: Router<any>) {
			current_router = next;
		},
		destroy() {
			node.removeEventListener('click', on_click);
		}
	};
}
