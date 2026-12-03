<script lang="ts">
	import Counter from './Counter.dev.svelte';
	let show = $state(true);
	export function hide() {
		show = false;
	}
</script>

<Counter start={1} />
{#if show}<Counter start={2} />{/if}
