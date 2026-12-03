<!--
	Keyboard menu in the style of game menus: arrow keys (or W/S), Home/End, Enter/Space to choose,
	Backspace to go back; disabled items are skipped. Works with the mouse too.
	Keys are read on the window while `active`, so it works while the NUI has keyboard focus
	without the menu element itself being focused.
-->
<script
	lang="ts"
	generics="Item extends { id: string | number; label: string; disabled?: boolean; description?: string }"
>
	import type { Snippet } from 'svelte';

	interface Props {
		items: readonly Item[];
		/** Index of the highlighted item. */
		selected?: number;
		title?: string;
		/** Listen to the keyboard. Default `true`. */
		active?: boolean;
		/** Wrap from the last item to the first and back. Default `true`. */
		loop?: boolean;
		onselect?: (item: Item, index: number) => void;
		/** Backspace. */
		onback?: () => void;
		/** Highlight moved. */
		onchange?: (item: Item, index: number) => void;
		/** Custom rendering of an item. */
		item?: Snippet<[Item, { selected: boolean; index: number }]>;
		class?: string;
	}

	let {
		items,
		selected = $bindable(0),
		title,
		active = true,
		loop = true,
		onselect,
		onback,
		onchange,
		item: item_snippet,
		class: class_name = ''
	}: Props = $props();

	const id = `sfx-menu-${Math.random().toString(36).slice(2, 10)}`;

	function step(from: number, direction: 1 | -1): number {
		const count = items.length;
		for (let n = 1; n <= count; n++) {
			let index = from + direction * n;
			if (loop) index = ((index % count) + count) % count;
			else if (index < 0 || index >= count) return from;
			if (!items[index].disabled) return index;
		}
		return from;
	}

	function highlight(index: number) {
		if (index === selected || index < 0 || index >= items.length) return;
		selected = index;
		onchange?.(items[index], index);
	}

	function choose(index: number) {
		const entry = items[index];
		if (entry === undefined || entry.disabled) return;
		onselect?.(entry, index);
	}

	function onkeydown(event: KeyboardEvent) {
		if (!active || event.defaultPrevented || items.length === 0) return;
		const target = event.target;
		if (
			target instanceof Element &&
			target.closest('input, textarea, select, [contenteditable="true"]')
		)
			return;
		switch (event.key) {
			case 'ArrowDown':
			case 's':
			case 'S':
				highlight(step(selected, 1));
				break;
			case 'ArrowUp':
			case 'w':
			case 'W':
				highlight(step(selected, -1));
				break;
			case 'Home':
				highlight(step(-1, 1));
				break;
			case 'End':
				highlight(step(items.length, -1));
				break;
			case 'Enter':
			case ' ':
				choose(selected);
				break;
			case 'Backspace':
				if (!onback) return;
				onback();
				break;
			default:
				return;
		}
		event.preventDefault();
	}
</script>

<svelte:window {onkeydown} />

<div class="sfx-menu {class_name}">
	{#if title}<div class="sfx-menu-title" id="{id}-title">{title}</div>{/if}
	<ul
		role="menu"
		tabindex="0"
		aria-labelledby={title ? `${id}-title` : undefined}
		aria-activedescendant={items[selected] ? `${id}-${selected}` : undefined}
	>
		{#each items as entry, index (entry.id)}
			<!-- Keyboard: handled for the whole menu by the window listener above (arrows, Enter). -->
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<li
				id="{id}-{index}"
				role="menuitem"
				class="sfx-menu-item"
				class:selected={index === selected}
				aria-disabled={entry.disabled ? 'true' : undefined}
				onpointerenter={() => !entry.disabled && highlight(index)}
				onclick={() => choose(index)}
			>
				{#if item_snippet}
					{@render item_snippet(entry, { selected: index === selected, index })}
				{:else}
					<span class="sfx-menu-label">{entry.label}</span>
					{#if entry.description && index === selected}
						<span class="sfx-menu-description">{entry.description}</span>
					{/if}
				{/if}
			</li>
		{/each}
	</ul>
</div>

<style>
	.sfx-menu {
		width: var(--sfx-menu-width, 20rem);
		background: var(--sfx-surface, #15171c);
		color: var(--sfx-text, #e8eaed);
		border-radius: var(--sfx-radius, 0.5rem);
		overflow: hidden;
		user-select: none;
	}

	.sfx-menu-title {
		padding: 0.75rem 1rem;
		font-weight: 600;
		background: var(--sfx-accent, #3b82f6);
		color: var(--sfx-on-accent, #fff);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0.25rem 0;
	}

	.sfx-menu-item {
		display: flex;
		flex-direction: column;
		padding: 0.5rem 1rem;
		cursor: pointer;
	}

	.sfx-menu-item.selected {
		background: var(--sfx-highlight, rgb(255 255 255 / 0.1));
	}

	.sfx-menu-item[aria-disabled='true'] {
		opacity: 0.45;
		cursor: default;
	}

	.sfx-menu-description {
		font-size: 0.8em;
		opacity: 0.7;
	}
</style>
