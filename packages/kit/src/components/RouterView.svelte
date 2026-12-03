<!--
	Renders the page of the current route with `params` and `query` as props. Pages declared with
	`load` are loaded on first visit (and kept); `loading` and `error` snippets cover the wait.
	A page stays mounted when only its params change.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { RouteComponent, RouteDefinition, RouteMatch, Router } from '../router.js';

	interface Props {
		router: Router<any>;
		loading?: Snippet;
		error?: Snippet<[unknown]>;
	}

	let { router, loading, error: error_snippet }: Props = $props();

	// A cache read only when the route changes: it does not need to be reactive.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const loaded = new Map<RouteDefinition, RouteComponent>();
	let view = $state.raw<{ match: RouteMatch; component: RouteComponent } | null>(null);
	let failure = $state.raw<unknown>(null);
	let pending = $state(false);

	$effect(() => {
		let token = 0;
		return router.subscribe((match) => {
			const id = ++token;
			const route = match.route;
			const ready = route.component ?? loaded.get(route);
			failure = null;
			if (ready) {
				pending = false;
				view = { match, component: ready };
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
					view = { match, component: module.default };
				},
				(error) => {
					if (id !== token) return;
					pending = false;
					failure = error;
				}
			);
		});
	});
</script>

{#if failure !== null}
	{#if error_snippet}{@render error_snippet(failure)}{/if}
{:else if pending && loading}
	{@render loading()}
{:else if view}
	<view.component params={view.match.params} query={view.match.query} />
{/if}
