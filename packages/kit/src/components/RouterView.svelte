<!--
	Renders the page of the current route with `params` and `query` as props. Pages declared with
	`load` are loaded on first visit (and kept); `loading` and `error` snippets cover the wait.
	A page stays mounted when only its params change. Pages listed in `keep` (or all with
	`keep={true}`) stay mounted, hidden, when the player leaves them, and come back as they were.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { RouteComponent, RouteDefinition, RouteMatch, Router } from '../router.js';

	interface Props {
		router: Router<any>;
		/** Route patterns whose page stays mounted when left, or `true` for every page. */
		keep?: boolean | readonly string[];
		loading?: Snippet;
		error?: Snippet<[unknown]>;
	}

	let { router, keep = false, loading, error: error_snippet }: Props = $props();

	interface View {
		match: RouteMatch;
		component: RouteComponent;
	}

	// A cache read only when the route changes: it does not need to be reactive.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const loaded = new Map<RouteDefinition, RouteComponent>();
	let view = $state.raw<View | null>(null);
	let kept = $state.raw<View[]>([]);
	let failure = $state.raw<unknown>(null);
	let pending = $state(false);

	const is_kept = (pattern: string) =>
		keep === true || (Array.isArray(keep) && keep.includes(pattern));

	function show(next: View) {
		view = next;
		if (!is_kept(next.match.pattern)) return;
		const index = kept.findIndex((entry) => entry.match.pattern === next.match.pattern);
		if (index === -1) kept = [...kept, next];
		else kept = kept.map((entry, i) => (i === index ? next : entry));
	}

	$effect(() => {
		let token = 0;
		return router.subscribe((match) => {
			const id = ++token;
			const route = match.route;
			const ready = route.component ?? loaded.get(route);
			failure = null;
			if (ready) {
				pending = false;
				show({ match, component: ready });
				return;
			}
			if (!route.load) {
				failure = new Error(`route ${match.pattern} has no component`);
				return;
			}
			pending = true;
			route.load().then(
				(module) => {
					loaded.set(route, module.default);
					if (id !== token) return;
					pending = false;
					show({ match, component: module.default });
				},
				(error) => {
					if (id !== token) return;
					pending = false;
					failure = error;
				}
			);
		});
	});

	const current_pattern = $derived(
		failure === null && !(pending && loading) && view !== null ? view.match.pattern : null
	);
</script>

{#each kept as entry (entry.match.pattern)}
	<div
		class="sfx-route"
		data-route={entry.match.pattern}
		hidden={entry.match.pattern !== current_pattern}
	>
		<entry.component params={entry.match.params} query={entry.match.query} />
	</div>
{/each}

{#if failure !== null}
	{#if error_snippet}{@render error_snippet(failure)}{/if}
{:else if pending && loading}
	{@render loading()}
{:else if view && !is_kept(view.match.pattern)}
	<view.component params={view.match.params} query={view.match.query} />
{/if}

<style>
	.sfx-route:not([hidden]) {
		display: contents;
	}
</style>
