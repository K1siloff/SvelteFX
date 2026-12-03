<!-- A VirtualList over a list the test changes in place, as a page would. -->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import VirtualList from '../../src/components/VirtualList.svelte';

	type Item = { slot: number; name: string };
	let {
		initial,
		...rest
	}: { initial: Item[] } & Omit<ComponentProps<typeof VirtualList<Item>>, 'items'> = $props();

	// svelte-ignore state_referenced_locally
	const list = $state(initial);

	export function prepend(more: Item[]) {
		list.unshift(...more);
	}
</script>

<VirtualList items={list} {...rest} />
