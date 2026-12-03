<script lang="ts">
	import { getContext } from 'svelte';
	const label = getContext<string>('label');
</script>

<i data-context>{label}</i>
