<script lang="ts">
	import type { Snippet } from 'svelte';
	import ErrorBoundary from '../../src/components/ErrorBoundary.svelte';
	import Fragile from './Fragile.svelte';

	let {
		bridge,
		screen,
		details = false,
		fallback
	}: {
		bridge?: { reportError(error: unknown, context?: object): void };
		screen: { broken: boolean };
		details?: boolean;
		fallback?: Snippet<[unknown, () => void]>;
	} = $props();
</script>

<ErrorBoundary {bridge} name="Bank" {details} {fallback}><Fragile {screen} /></ErrorBoundary>
