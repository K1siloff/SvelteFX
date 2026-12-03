<!--
	Renders its content in another element (default `document.body`): above the HUD, outside a
	parent with `overflow: hidden` or a transform. Contexts, reactivity and transitions keep working;
	the content leaves (with its outro) when the Portal does.
-->
<script lang="ts">
	import { getAllContexts, mount, unmount, type Snippet } from 'svelte';
	import PortalContent from './PortalContent.svelte';

	interface Props {
		/** Element or CSS selector. Default `'body'`. */
		target?: HTMLElement | string;
		children: Snippet;
	}

	let { target = 'body', children }: Props = $props();
	const context = getAllContexts();

	$effect(() => {
		const element = typeof target === 'string' ? document.querySelector(target) : target;
		if (!(element instanceof HTMLElement)) {
			throw new Error(`Portal: no element matches "${String(target)}"`);
		}
		const instance = mount(PortalContent, { target: element, props: { children }, context });
		return () => void unmount(instance, { outro: true });
	});
</script>
