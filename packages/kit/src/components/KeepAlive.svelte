<!--
	Keeps the content of the last `max` keys mounted and shows only the current one, so a tab or
	phone app keeps its state (scroll, inputs, loaded data) when the player comes back to it.
	Hidden content stays mounted: its effects keep running.
-->
<script lang="ts" generics="K extends string | number">
	import type { Snippet } from 'svelte';

	interface Props {
		key: K;
		/** Keys kept mounted; the least recently shown one is dropped first. Default `10`. */
		max?: number;
		children: Snippet<[K]>;
	}

	let { key, max = 10, children }: Props = $props();

	// Bookkeeping only, read inside the derived below: not reactive state.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const last_shown = new Map<K, number>();
	let clock = 0;
	let kept: K[] = [];

	const keys = $derived.by(() => {
		last_shown.set(key, ++clock);
		let next = kept.includes(key) ? kept : [...kept, key];
		while (next.length > Math.max(1, max)) {
			let oldest = next[0];
			for (const k of next)
				if ((last_shown.get(k) ?? 0) < (last_shown.get(oldest) ?? 0)) oldest = k;
			last_shown.delete(oldest);
			next = next.filter((k) => k !== oldest);
		}
		kept = next;
		return next;
	});
</script>

{#each keys as k (k)}
	<div class="sfx-keep-alive" data-key={k} hidden={k !== key}>{@render children(k)}</div>
{/each}

<style>
	.sfx-keep-alive:not([hidden]) {
		display: contents;
	}
</style>
