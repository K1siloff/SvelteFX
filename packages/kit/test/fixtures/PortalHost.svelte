<script module lang="ts">
	import Inner from './PortalInner.svelte';
</script>

<script lang="ts">
	import { setContext } from 'svelte';
	import Portal from '../../src/components/Portal.svelte';

	let { target }: { target: HTMLElement } = $props();
	setContext('label', 'from context');
	let open = $state(true);
	let count = $state(0);
	export function toggle() {
		open = !open;
	}
	export function bump() {
		count++;
	}
</script>

<section data-host>
	{#if open}
		<Portal {target}
			><p data-portal>{count}</p>
			<span><Inner /></span></Portal
		>
	{/if}
</section>
