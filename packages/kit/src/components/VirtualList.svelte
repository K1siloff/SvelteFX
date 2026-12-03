<!--
	Renders only the items in view (plus `overscan`): a 500,000-message history costs what a
	screenful costs. Items have a fixed size (`itemHeight`, the fastest) or are measured as they
	render (`estimateSize`); `columns` makes a grid, `horizontal` a row, `reverse` a chat that starts
	at the end and stays there while messages arrive.
-->
<script lang="ts" generics="T">
	import { untrack, type Snippet } from 'svelte';
	import { createVirtualizer, type ScrollAlign } from '../virtualizer.js';

	interface Props {
		items: readonly T[];
		/** Fixed size of an item (a row of a grid) along the scroll, in px. Items are not measured. */
		itemHeight?: number;
		/** Same as `itemHeight`, for horizontal lists. */
		itemSize?: number;
		/** Size of an item before it is measured, in px, when items size themselves. Default `40`. */
		estimateSize?: number;
		/** Height of the list in px. Default: the height its container gives it. */
		height?: number;
		/** Width of the list in px (horizontal lists). Default: the width its container gives it. */
		width?: number;
		/** Items per row (per column when horizontal). */
		columns?: number;
		/** Space between items, in px. */
		gap?: number;
		/** Rows rendered beyond each edge of the view. Default `3`. */
		overscan?: number;
		/** Scrolls sideways. */
		horizontal?: boolean;
		/**
		 * Chat: starts at the last item, aligns short content to the end, and keeps the end in view
		 * while items are added or grow, until the player scrolls away.
		 */
		reverse?: boolean;
		/** Indices kept in the page while out of view (a focused input, a playing video). */
		keepMounted?: readonly number[];
		/** Indices that stick to the top while their section is in view (headers), ascending. */
		sticky?: readonly number[];
		/**
		 * Identity of an item: rows follow their item when the list is reordered, measured sizes are
		 * kept, and items added above the view do not move what the player is looking at.
		 */
		key?: (item: T, index: number) => unknown;
		/** Called with the rendered range when it changes. */
		onRangeChange?: (range: { start: number; end: number }) => void;
		/** Called once per item count when the view comes within `threshold` px of the end. */
		onEndReached?: () => void;
		/** Called once per item count when the view comes within `threshold` px of the start. */
		onStartReached?: () => void;
		/** Distance for `onEndReached` / `onStartReached`, in px. Default: half the view. */
		threshold?: number;
		children: Snippet<[T, number]>;
		/** Shown when `items` is empty. */
		empty?: Snippet;
		/**
		 * Rendered once over the rows and scrolling with them, for what is placed by index rather
		 * than drawn in a row: a selection highlight that slides from row to row, a drop marker.
		 * Position it absolutely; `0` is the top of the first item.
		 */
		overlay?: Snippet;
		class?: string;
		label?: string;
	}

	let {
		items,
		itemHeight,
		itemSize,
		estimateSize = 40,
		height,
		width,
		columns = 1,
		gap = 0,
		overscan = 3,
		horizontal = false,
		reverse = false,
		keepMounted = [],
		sticky = [],
		key,
		onRangeChange,
		onEndReached,
		onStartReached,
		threshold,
		children,
		empty,
		overlay,
		class: class_name = '',
		label
	}: Props = $props();

	const fixed_size = $derived(itemSize ?? itemHeight);
	const fixed = $derived(fixed_size !== undefined);
	const item_size = $derived(fixed_size ?? estimateSize);

	const layout = createVirtualizer({ count: 0, estimateSize: 40 });
	/** Bumped whenever `layout` changes, since it is not reactive itself. */
	let version = $state(0);
	let scroll = $state(0);
	let measured_height = $state(0);
	let measured_width = $state(0);
	let viewport_element = $state<HTMLDivElement>();

	const viewport = $derived(horizontal ? (width ?? measured_width) : (height ?? measured_height));
	/** Padding of the list along the scroll: the items sit between, and so does the view. */
	let lead = $state(0);
	let trail = $state(0);
	const inner = $derived(Math.max(0, viewport - lead - trail));
	/** True while a reverse list is kept at its end. */
	let stuck = untrack(() => reverse);
	/** `scroll` was changed by the list and must be written to the element after the next render. */
	let write_scroll = false;
	/** First visible item at the last render: it keeps its place when items are added above. */
	let anchor: { key: unknown; index: number; shift: number } | null = null;
	/** Measured sizes by key (by index without `key`), kept when `items` changes. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache, nothing renders from it
	let sizes = new Map<unknown, number>();

	const key_of = (list: readonly T[], index: number) => (key ? key(list[index], index) : index);

	function read_scroll() {
		if (!viewport_element) return scroll;
		return horizontal ? viewport_element.scrollLeft : viewport_element.scrollTop;
	}

	/** Where the list last scrolled itself: the scroll event that follows is not the player's. */
	let written = NaN;

	function apply_scroll(value: number, smooth = false) {
		if (!viewport_element) return;
		if (smooth && typeof viewport_element.scrollTo === 'function') {
			written = NaN;
			viewport_element.scrollTo({ [horizontal ? 'left' : 'top']: value, behavior: 'smooth' });
			return;
		}
		if (horizontal) viewport_element.scrollLeft = value;
		else viewport_element.scrollTop = value;
		written = read_scroll();
	}

	// Rebuilds the layout before the page renders when the items or the sizing change.
	$effect.pre(() => {
		const list = items;
		const count = list.length;
		const options = { count, estimateSize: item_size, columns, gap };
		const measuring = !fixed;
		untrack(() => {
			const previous = anchor;
			if (measuring) {
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- same cache
				const kept = new Map<unknown, number>();
				layout.reset(options, (i) => {
					const k = key_of(list, i);
					const size = sizes.get(k);
					if (size !== undefined) kept.set(k, size);
					return size;
				});
				sizes = kept;
			} else {
				sizes.clear();
				layout.reset(options);
			}
			// items added or removed above the view: the anchor item stays where it was
			if (key && previous && !(reverse && stuck)) {
				let index = previous.index;
				if (index >= count || key_of(list, index) !== previous.key) {
					index = list.findIndex((item, i) => key(item, i) === previous.key);
				}
				if (index >= 0) {
					const next = Math.max(0, layout.offsetOf(index) - previous.shift);
					if (Math.abs(next - scroll) >= 0.5) {
						scroll = next;
						write_scroll = true;
					}
				}
			}
			version++;
		});
	});

	const total = $derived.by(() => {
		void version;
		return layout.total();
	});
	const range = $derived.by(() => {
		void version;
		return layout.range(scroll - lead, viewport, overscan);
	});

	/** The sticky header in effect, and where it stands. */
	const pinned = $derived.by(() => {
		void version;
		let index = -1;
		let next = -1;
		for (const s of sticky) {
			if (s < 0 || s >= layout.count) continue;
			if (layout.offsetOf(s) <= scroll) index = s;
			else {
				next = s;
				break;
			}
		}
		if (index < 0) return null;
		let offset = scroll;
		if (next >= 0) offset = Math.min(offset, layout.offsetOf(next) - layout.sizeOf(index) - gap);
		return { index, offset: Math.max(layout.offsetOf(index), offset) };
	});

	const lane = $derived.by(() => {
		const share = `(100% - ${(columns - 1) * gap}px) / ${columns}`;
		return {
			size: columns === 1 ? '100%' : `calc(${share})`,
			at: (column: number) =>
				column === 0 ? '0px' : `calc(${share} * ${column} + ${column * gap}px)`
		};
	});

	interface Entry {
		index: number;
		offset: number;
		lane: string;
		pinned: boolean;
	}

	const rendered = $derived.by((): Entry[] => {
		void version;
		const { start, end } = range;
		const extra: number[] = [];
		for (const i of keepMounted) {
			if (i >= 0 && i < layout.count && (i < start || i >= end) && !extra.includes(i))
				extra.push(i);
		}
		const pin = pinned;
		if (pin && (pin.index < start || pin.index >= end) && !extra.includes(pin.index)) {
			extra.push(pin.index);
		}
		extra.sort((a, b) => a - b);
		const indices: number[] = [];
		let e = 0;
		while (e < extra.length && extra[e] < start) indices.push(extra[e++]);
		for (let i = start; i < end; i++) indices.push(i);
		while (e < extra.length) indices.push(extra[e++]);
		return indices.map((index) => ({
			index,
			offset: pin?.index === index ? pin.offset : layout.offsetOf(index),
			lane: lane.at(index % columns),
			pinned: pin?.index === index
		}));
	});

	// Measuring: one ResizeObserver for the list; each rendered item reports its own size.
	const index_of = new WeakMap<Element, number>();
	let observer: ResizeObserver | undefined;

	function on_resize(entries: ResizeObserverEntry[]) {
		const current = read_scroll();
		let shift = 0;
		let changed = false;
		for (const entry of entries) {
			const index = index_of.get(entry.target);
			if (index === undefined || index >= layout.count || !entry.target.isConnected) continue;
			const box = entry.borderBoxSize?.[0];
			const element = entry.target as HTMLElement;
			let size: number;
			if (box) size = horizontal ? box.inlineSize : box.blockSize;
			else size = horizontal ? element.offsetWidth : element.offsetHeight;
			const before = layout.offsetOf(index);
			const delta = layout.measure(index, size);
			sizes.set(key_of(items, index), size);
			if (delta !== 0) {
				changed = true;
				// an item above the view grew or shrank: the view moves with it
				if (before < current) shift += delta;
			}
		}
		if (!changed) return;
		if (shift !== 0 && !(reverse && stuck)) {
			scroll = Math.max(0, current + shift);
			write_scroll = true;
		}
		version++;
	}

	function measure(node: HTMLElement, index: number) {
		if (fixed || typeof ResizeObserver === 'undefined') return;
		observer ??= new ResizeObserver(on_resize);
		index_of.set(node, index);
		observer.observe(node);
		return {
			update(next: number) {
				if (index_of.get(node) === next) return;
				index_of.set(node, next);
				// a reused row now shows another item: observing it again reports its size
				observer?.unobserve(node);
				observer?.observe(node);
			},
			destroy() {
				index_of.delete(node);
				observer?.unobserve(node);
			}
		};
	}

	// scrollToIndex: sizes found on the way move the target, so it is checked again on the
	// following frames until the item stands where it was asked.
	let correction = 0;

	function stop_correcting() {
		if (correction && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(correction);
		correction = 0;
	}

	function correct(index: number, align: ScrollAlign, smooth: boolean) {
		stop_correcting();
		if (typeof requestAnimationFrame !== 'function') return;
		let frames = 0;
		let last = NaN;
		let still = 0;
		const step = () => {
			correction = 0;
			if (!viewport_element || ++frames > 120) return;
			const now = read_scroll();
			still = Math.abs(now - last) < 1 ? still + 1 : 0;
			last = now;
			if (smooth && still < 2) {
				correction = requestAnimationFrame(step);
				return;
			}
			const target = layout.offsetFor(index, inner, now, align);
			if (Math.abs(target - now) >= 1) {
				smooth = false;
				still = 0;
				scroll = target;
				apply_scroll(target);
			} else if (still >= 2) return;
			correction = requestAnimationFrame(step);
		};
		correction = requestAnimationFrame(step);
	}

	// the player taking the scroll stops a correction (passive: scrolling is never delayed)
	$effect(() => {
		const element = viewport_element;
		if (!element) return;
		for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
			element.addEventListener(type, stop_correcting, { passive: true });
		}
		return () => {
			for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
				element.removeEventListener(type, stop_correcting);
			}
		};
	});

	$effect(() => () => {
		observer?.disconnect();
		stop_correcting();
	});

	$effect(() => {
		void viewport;
		if (!viewport_element || typeof getComputedStyle !== 'function') return;
		const style = getComputedStyle(viewport_element);
		lead = parseFloat(horizontal ? style.paddingLeft : style.paddingTop) || 0;
		trail = parseFloat(horizontal ? style.paddingRight : style.paddingBottom) || 0;
	});

	// After each render: keep a reverse list at its end, write the scroll the list chose, and note
	// the anchor item for the next change of `items`.
	let settled = false;
	$effect(() => {
		void version;
		const size = viewport;
		const end = Math.max(0, total - inner);
		if (!viewport_element) return;
		if (reverse && stuck && size > 0 && layout.count > 0 && Math.abs(scroll - end) >= 0.5) {
			scroll = end;
			write_scroll = true;
		}
		if (write_scroll) {
			write_scroll = false;
			apply_scroll(scroll);
		}
		if (size > 0) settled = true;
		const position = scroll;
		untrack(() => {
			if (!key || layout.count === 0) {
				anchor = null;
				return;
			}
			const index = layout.indexAt(position);
			anchor = { key: key_of(items, index), index, shift: layout.offsetOf(index) - position };
		});
	});

	$effect(() => {
		const { start, end } = range;
		if (onRangeChange) untrack(() => onRangeChange({ start, end }));
	});

	let end_fired = -1;
	let start_fired = -1;
	$effect(() => {
		const count = items.length;
		const size = viewport;
		const position = scroll;
		const reach = threshold ?? size / 2;
		const remaining = total - inner - position;
		if (count === 0 || size === 0) return;
		untrack(() => {
			if (!settled) return;
			if (onEndReached && end_fired !== count && remaining <= reach) {
				end_fired = count;
				onEndReached();
			}
			if (onStartReached && start_fired !== count && position <= reach) {
				start_fired = count;
				onStartReached();
			}
		});
	});

	function on_scroll() {
		const position = read_scroll();
		// the list's own scroll: sizes may have changed since, so it says nothing of the player
		if (Math.abs(position - written) < 1) return;
		written = NaN;
		scroll = position;
		if (reverse && viewport_element) {
			const max = horizontal
				? viewport_element.scrollWidth - viewport_element.clientWidth
				: viewport_element.scrollHeight - viewport_element.clientHeight;
			stuck = max - position <= 2;
		}
	}

	/** Scrolls so that item `index` is visible; `align` says where. */
	export function scrollToIndex(
		index: number,
		options: ScrollAlign | { align?: ScrollAlign; smooth?: boolean } = 'nearest'
	) {
		const { align = 'nearest', smooth = false } =
			typeof options === 'string' ? { align: options } : options;
		if (layout.count === 0) return;
		stuck = false;
		const target = layout.offsetFor(index, inner, read_scroll(), align);
		if (!smooth) scroll = target;
		apply_scroll(target, smooth);
		if (!fixed) correct(index, align, smooth);
	}

	/** Scrolls to `offset` px from the start. */
	export function scrollToOffset(offset: number, options: { smooth?: boolean } = {}) {
		stop_correcting();
		stuck = false;
		const target = Math.max(0, Math.min(offset, total - inner));
		if (!options.smooth) scroll = target;
		apply_scroll(target, options.smooth);
	}

	/** Scrolls to the last item; a reverse list then stays there again while items are added. */
	export function scrollToEnd(options: { smooth?: boolean } = {}) {
		if (layout.count === 0) return;
		scrollToIndex(layout.count - 1, { align: 'end', smooth: options.smooth });
		stuck = reverse;
	}

	/** The items currently rendered, `[start, end)`. */
	export function getRange() {
		return { start: range.start, end: range.end };
	}
</script>

{#snippet cell(entry: Entry)}
	<div
		class="sfx-virtual-item"
		class:sfx-virtual-fixed={fixed}
		class:sfx-virtual-pinned={entry.pinned}
		role="listitem"
		aria-posinset={entry.index + 1}
		aria-setsize={items.length}
		style:transform={horizontal ? `translateX(${entry.offset}px)` : `translateY(${entry.offset}px)`}
		style:top={horizontal ? entry.lane : '0px'}
		style:left={horizontal ? '0px' : entry.lane}
		style:width={horizontal ? (fixed ? `${item_size}px` : undefined) : lane.size}
		style:height={horizontal ? lane.size : fixed ? `${item_size}px` : undefined}
		use:measure={entry.index}
	>
		{@render children(items[entry.index], entry.index)}
	</div>
{/snippet}

<div
	bind:this={viewport_element}
	bind:clientHeight={measured_height}
	bind:clientWidth={measured_width}
	class="sfx-virtual {class_name}"
	class:sfx-virtual-horizontal={horizontal}
	class:sfx-virtual-reverse={reverse}
	style:height={height === undefined ? undefined : `${height}px`}
	style:width={width === undefined ? undefined : `${width}px`}
	onscroll={on_scroll}
>
	{#if items.length === 0}
		{@render empty?.()}
	{:else}
		<div
			class="sfx-virtual-rows"
			role="list"
			aria-label={label}
			style:height={horizontal ? '100%' : `${total}px`}
			style:width={horizontal ? `${total}px` : '100%'}
		>
			{#if key}
				{#each rendered as entry (key(items[entry.index], entry.index))}{@render cell(entry)}{/each}
			{:else}
				<!-- Unkeyed on purpose: rows are reused while scrolling instead of being recreated. -->
				<!-- eslint-disable-next-line svelte/require-each-key -->
				{#each rendered as entry}{@render cell(entry)}{/each}
			{/if}
			{@render overlay?.()}
		</div>
	{/if}
</div>

<style>
	.sfx-virtual {
		overflow-x: hidden;
		overflow-y: auto;
		/* the list moves the view itself when sizes change; the browser must not do it too */
		overflow-anchor: none;
		contain: content;
	}

	.sfx-virtual-horizontal {
		overflow-x: auto;
		overflow-y: hidden;
	}

	.sfx-virtual-reverse {
		display: flex;
		flex-direction: column;
	}

	.sfx-virtual-reverse.sfx-virtual-horizontal {
		flex-direction: row;
	}

	.sfx-virtual-rows {
		position: relative;
		flex: none;
	}

	.sfx-virtual-reverse > .sfx-virtual-rows {
		margin-top: auto;
	}

	.sfx-virtual-reverse.sfx-virtual-horizontal > .sfx-virtual-rows {
		margin-top: 0;
		margin-left: auto;
	}

	.sfx-virtual-item {
		position: absolute;
		box-sizing: border-box;
		/* contains the margins of the content, so the measured size is the whole item */
		display: flow-root;
	}

	.sfx-virtual-fixed {
		overflow: hidden;
	}

	.sfx-virtual-pinned {
		z-index: 1;
	}
</style>
