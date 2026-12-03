<script lang="ts">
	import KeepAlive from '../../src/components/KeepAlive.svelte';
	import Counter from './Counter.dev.svelte';

	let current = $state('a');
	export function show(key: string) {
		current = key;
	}
</script>

<KeepAlive key={current} max={2}>
	{#snippet children(key)}<p data-tab={key}><Counter /></p>{/snippet}
</KeepAlive>
