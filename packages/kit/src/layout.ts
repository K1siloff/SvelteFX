// Layout animations: an element that moves or resizes because the page changed (an item removed
// above it, a panel that opens, a grid that reflows) glides from where it was to where it is, and
// two elements with the same `id` hand over one to the other (a tab underline, a card that opens
// into a page), like Motion's `layout` and `layoutId`. FLIP: the new place is measured, the element
// is drawn at the old one with a transform, then the transform springs away. Measuring happens
// after the change and before paint, so nothing flashes.
import { animate, valueOf, valuesOf, writeValues, type SpringOptions } from './animate.js';

export interface LayoutOptions {
	/** Shared layout: an element mounting with the `id` of one leaving takes over its place. */
	id?: string;
	/**
	 * `'position'` moves only (text keeps its shape); `'size'` also scales from the old size,
	 * correcting the border radius. Default `'size'`.
	 */
	mode?: 'position' | 'size';
	transition?: SpringOptions;
}

interface Box {
	left: number;
	top: number;
	width: number;
	height: number;
}

interface Entry {
	element: HTMLElement;
	options: LayoutOptions;
	/**
	 * Where the element is laid out, without transforms: relative to the nearest `layout`
	 * ancestor (an item moving with its list is not animated twice), else to the page.
	 */
	box: Box | null;
	/** The same in page coordinates. */
	page: Box | null;
	parent: Entry | null;
	radius: number;
}

const entries = new Set<Entry>();
const entry_of = new WeakMap<Element, Entry>();
/** Elements that left with an `id`, and where they were drawn. */
const departed = new Map<string, { box: Box; time: number }>();
let resize_observer: ResizeObserver | undefined;
let mutation_observer: MutationObserver | undefined;
let scheduled = false;
let scroll_stale = false;

function page_box(element: Element): Box {
	const rect = element.getBoundingClientRect();
	return {
		left: rect.left + (globalThis.scrollX ?? 0),
		top: rect.top + (globalThis.scrollY ?? 0),
		width: rect.width,
		height: rect.height
	};
}

/** Where the element is drawn now: its layout box moved by the layout animation in progress. */
function drawn(entry: Entry): Box | null {
	if (!entry.box) return null;
	const { box, element } = entry;
	const sx = valueOf(element, 'layoutScaleX');
	const sy = valueOf(element, 'layoutScaleY');
	const width = box.width * sx;
	const height = box.height * sy;
	return {
		left: box.left + box.width / 2 - width / 2 + valueOf(element, 'layoutX'),
		top: box.top + box.height / 2 - height / 2 + valueOf(element, 'layoutY'),
		width,
		height
	};
}

function ancestor(entry: Entry): Entry | null {
	for (let node = entry.element.parentElement; node; node = node.parentElement) {
		const found = entry_of.get(node);
		if (found && entries.has(found)) return found;
	}
	return null;
}

const relative = (box: Box, to: Box | null): Box =>
	to ? { ...box, left: box.left - to.left, top: box.top - to.top } : box;

/** Layout boxes of every entry, without any transform of ours, aligned with `list`. */
function measure(list: Entry[]): Array<{ box: Box; page: Box; parent: Entry | null }> {
	const saved = list.map((entry) => entry.element.style.transform);
	for (const entry of list) entry.element.style.transform = 'none';
	const pages = list.map((entry) => page_box(entry.element));
	list.forEach((entry, i) => (entry.element.style.transform = saved[i]));
	const index = new Map(list.map((entry, i) => [entry, i]));
	return list.map((entry, i) => {
		const parent = ancestor(entry);
		const parent_page = parent ? pages[index.get(parent)!] : null;
		return { box: relative(pages[i], parent_page), page: pages[i], parent };
	});
}

const same = (a: Box, b: Box) =>
	Math.abs(a.left - b.left) < 0.5 &&
	Math.abs(a.top - b.top) < 0.5 &&
	Math.abs(a.width - b.width) < 0.5 &&
	Math.abs(a.height - b.height) < 0.5;

/** Draws `entry` at `from` (where it was seen) and lets it spring to its layout box `to`. */
function fly(entry: Entry, from: Box, to: Box) {
	if (to.width === 0 || to.height === 0) return;
	const size = (entry.options.mode ?? 'size') === 'size';
	const sx = size ? from.width / to.width : 1;
	const sy = size ? from.height / to.height : 1;
	// centers for a scale around the center; corners when only moving
	const dx = size ? from.left + from.width / 2 - (to.left + to.width / 2) : from.left - to.left;
	const dy = size ? from.top + from.height / 2 - (to.top + to.height / 2) : from.top - to.top;
	writeValues(
		entry.element,
		{ layoutX: dx, layoutY: dy, layoutScaleX: sx, layoutScaleY: sy },
		size ? entry.radius : 0
	);
	// the speed the element had keeps going: an interrupted layout animation does not jerk
	void animate(
		entry.element,
		{ layoutX: 0, layoutY: 0, layoutScaleX: 1, layoutScaleY: 1 } as Record<string, number>,
		{ stiffness: 400, damping: 38, ...entry.options.transition }
	);
}

function update() {
	scheduled = false;
	if (entries.size === 0) return;
	const list = [...entries];
	const seen = list.map(drawn);
	const measured = measure(list);
	const silent = scroll_stale;
	scroll_stale = false;
	list.forEach((entry, i) => {
		const before = seen[i];
		const { box, page, parent } = measured[i];
		const moved = entry.box && entry.parent === parent && !same(entry.box, box);
		entry.box = box;
		entry.page = page;
		entry.parent = parent;
		if (moved && before && !silent) fly(entry, before, box);
	});
}

function schedule() {
	if (scheduled) return;
	scheduled = true;
	queueMicrotask(update);
}

function on_scroll() {
	// scrolling moves boxes in page coordinates without any layout change: re-measure quietly
	scroll_stale = true;
	schedule();
}

function observe(entry: Entry) {
	if (typeof ResizeObserver === 'function') {
		resize_observer ??= new ResizeObserver(() => update());
		resize_observer.observe(entry.element);
		if (entry.element.parentElement) resize_observer.observe(entry.element.parentElement);
	}
	if (!mutation_observer && typeof MutationObserver === 'function') {
		mutation_observer = new MutationObserver(schedule);
		mutation_observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['class', 'hidden', 'open']
		});
		addEventListener('resize', schedule);
		addEventListener('scroll', on_scroll, { capture: true, passive: true });
	}
}

function forget(entry: Entry) {
	entries.delete(entry);
	resize_observer?.unobserve(entry.element);
	if (entries.size === 0) {
		resize_observer?.disconnect();
		resize_observer = undefined;
		mutation_observer?.disconnect();
		mutation_observer = undefined;
		removeEventListener('resize', schedule);
		removeEventListener('scroll', on_scroll, { capture: true });
	}
}

/** Measures every `layout` element again now: after a change the observers cannot see. */
export function updateLayout() {
	update();
}

/**
 * `use:layout`: the element glides to its new place when the page around it changes, and with
 * `id`, takes over from the element of the same `id` that was there.
 */
export function layout(node: HTMLElement, options: LayoutOptions = {}) {
	const radius = Number.parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0;
	const entry: Entry = { element: node, options, box: null, page: null, parent: null, radius };
	valuesOf(node);
	entry_of.set(node, entry);
	const id = options.id;
	// where the element with this id is drawn (still in the page, or just gone), page coordinates
	let from: Box | null = null;
	if (id !== undefined) {
		for (const other of entries) {
			if (other.options.id === id && other.element.isConnected) from = page_box(other.element);
		}
		const left = departed.get(id);
		if (!from && left && performance.now() - left.time < 1000) from = left.box;
		departed.delete(id);
	}
	entries.add(entry);
	observe(entry);
	const list = [...entries];
	const measured = measure(list)[list.indexOf(entry)];
	entry.box = measured.box;
	entry.page = measured.page;
	entry.parent = measured.parent;
	if (from) fly(entry, relative(from, entry.parent?.page ?? null), entry.box);

	return {
		update(next: LayoutOptions = {}) {
			entry.options = next;
		},
		destroy() {
			const id = entry.options.id;
			if (id !== undefined) {
				let box = node.isConnected ? page_box(node) : drawn(entry);
				const parent = entry.parent?.page;
				if (box && !node.isConnected && parent) {
					box = { ...box, left: box.left + parent.left, top: box.top + parent.top };
				}
				if (box) departed.set(id, { box, time: performance.now() });
			}
			forget(entry);
		}
	};
}
