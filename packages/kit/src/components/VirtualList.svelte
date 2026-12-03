<!--
	Renders only the rows in view (plus `overscan`): a 5000-slot inventory costs what a screenful
	costs. Fixed item height; `columns` turns it into a grid.
-->
<script lang="ts" generics="T">
	import type { Snippet } from 'svelte';
	import { scrollTopFor, virtualRange } from '../virtual.js';

	interface Props {
		items: readonly T[];
		/** Height of one item (one row of a grid), in px. */
		itemHeight: number;
		/** Height of the list in px. Default: the height its container gives it. */
		height?: number;
		columns?: number;
		/** Space between items, in px. */
		gap?: number;
		overscan?: number;
		/** Identity of an item: rows follow their item when the list is reordered. Default: position. */
		key?: (item: T, index: number) => unknown;
		children: Snippet<[T, number]>;
		/** Shown when `items` is empty. */
		empty?: Snippet;
		class?: string;
		label?: string;
	}

	let {
		items,
		itemHeight,
		height,
		columns = 1,
		gap = 0,
		overscan = 3,
		key,
		children,
		empty,
		class: class_name = '',
		label
	}: Props = $props();

	let scroll_top = $state(0);
	let measured = $state(0);
	let viewport_element: HTMLDivElement;

	const viewport = $derived(height ?? measured);
	const range = $derived(
		virtualRange({
			count: items.length,
			itemHeight,
			viewport,
			scrollTop: scroll_top,
			overscan,
			columns,
			gap
		})
	);
	const visible = $derived(items.slice(range.start, range.end));

	/** Scrolls so that item `index` is visible. */
	export function scrollToIndex(index: number, align: 'start' | 'nearest' = 'nearest') {
		const top = scrollTopFor(
			index,
			{ itemHeight, viewport, columns, gap, scrollTop: viewport_element.scrollTop },
			align
		);
		viewport_element.scrollTop = top;
		scroll_top = top;
	}
</script>

{#snippet cell(item: T, index: number)}
	<div
		class="sfx-virtual-item"
		role="listitem"
		aria-posinset={index + 1}
		aria-setsize={items.length}
		style:height="{itemHeight}px"
	>
		{@render children(item, index)}
	</div>
{/snippet}

<div
	bind:this={viewport_element}
	bind:clientHeight={measured}
	class="sfx-virtual {class_name}"
	style:height={height === undefined ? undefined : `${height}px`}
	onscroll={() => (scroll_top = viewport_element.scrollTop)}
>
	{#if items.length === 0}
		{@render empty?.()}
	{:else}
		<div
			class="sfx-virtual-rows"
			role="list"
			aria-label={label}
			style:padding-top="{range.paddingTop}px"
			style:padding-bottom="{range.paddingBottom}px"
			style:grid-template-columns="repeat({columns}, minmax(0, 1fr))"
			style:gap="{gap}px"
		>
			{#if key}
				{#each visible as item, i (key(item, range.start + i))}{@render cell(
						item,
						range.start + i
					)}{/each}
			{:else}
				<!-- Unkeyed on purpose: rows are reused while scrolling instead of being recreated. -->
				<!-- eslint-disable-next-line svelte/require-each-key -->
				{#each visible as item, i}{@render cell(item, range.start + i)}{/each}
			{/if}
		</div>
	{/if}
</div>

<style>
	.sfx-virtual {
		overflow-y: auto;
		contain: content;
	}

	.sfx-virtual-rows {
		display: grid;
		box-sizing: border-box;
	}

	.sfx-virtual-item {
		box-sizing: border-box;
		overflow: hidden;
	}
</style>
