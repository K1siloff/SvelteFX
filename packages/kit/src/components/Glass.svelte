<!--
	An element drawn as glass by the shared WebGL engine: `mode="blur"` (default, frosted),
	`"liquid"` or `"lens"`. Each setting (blur, refraction, light...) can be overridden.
	In FiveM it shows the game behind the page, which CSS `backdrop-filter` cannot.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { glass, type GlassProps } from '../glass.js';

	type Props = GlassProps &
		HTMLAttributes<HTMLElement> & {
			/** HTML tag rendered. Default `div`. */
			as?: string;
			/** The element (`bind:ref`). */
			ref?: HTMLElement | null;
			children?: Snippet;
		};

	let {
		as = 'div',
		ref = $bindable(null),
		children,
		mode,
		blur,
		refraction,
		bezel,
		light,
		shadow,
		saturation,
		brightness,
		fusion,
		tint,
		...rest
	}: Props = $props();

	const settings = $derived<GlassProps>({
		mode,
		blur,
		refraction,
		bezel,
		light,
		shadow,
		saturation,
		brightness,
		fusion,
		tint
	});
</script>

<svelte:element this={as} bind:this={ref} {...rest} use:glass={settings}>
	{@render children?.()}
</svelte:element>
