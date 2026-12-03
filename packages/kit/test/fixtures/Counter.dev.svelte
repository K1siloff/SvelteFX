<script lang="ts">
	let { start = 0 }: { start?: number } = $props();
	// Only the initial value is wanted.
	// svelte-ignore state_referenced_locally
	let count = $state(start);
	export function increment() {
		count++;
	}
</script>

<button onclick={() => count++}>{count}</button>
