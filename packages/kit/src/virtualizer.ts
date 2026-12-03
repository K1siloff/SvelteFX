// Layout of a virtual list or grid whose items may each have their own size. Row offsets come
// from a Fenwick tree (binary indexed tree): the offset of a row, the row at an offset and a size
// change all cost O(log n), so 500,000 messages cost what 50 do.

export type ScrollAlign = 'start' | 'center' | 'end' | 'nearest';

export interface VirtualizerOptions {
	/** Number of items. */
	count: number;
	/** Size of an item (a row of a grid) before it is measured, in px. */
	estimateSize: number;
	/** Items per row. Default `1`. */
	columns?: number;
	/** Space between rows, in px. Default `0`. */
	gap?: number;
}

/** Returned by `createVirtualizer`. */
export interface Virtualizer {
	readonly count: number;
	readonly rows: number;
	/** Size of the whole list, in px. */
	total(): number;
	/** Where the row of item `index` starts, in px. */
	offsetOf(index: number): number;
	/** Size of the row of item `index`, in px. */
	sizeOf(index: number): number;
	/** First item of the row at `offset` (px). */
	indexAt(offset: number): number;
	/** Items to render for a scroll position: `[start, end)`, plus `overscan` rows each side. */
	range(offset: number, viewport: number, overscan?: number): { start: number; end: number };
	/** Records the measured size of item `index`. Returns how much its row grew, in px. */
	measure(index: number, size: number): number;
	/** Whether item `index` was measured. */
	measured(index: number): boolean;
	/** Starts again for new options; `known` gives the sizes already measured (by key). */
	reset(options: VirtualizerOptions, known?: (index: number) => number | undefined): void;
	/** Scroll offset that shows item `index` with `align`, from the `current` one. */
	offsetFor(index: number, viewport: number, current: number, align?: ScrollAlign): number;
}

/**
 * Layout of a virtual list or grid with items of different sizes: which rows to render for a
 * scroll position, and the offset of each. Measured sizes update it in O(log n). `VirtualList.svelte`
 * is built on it; use it directly for a custom list.
 */
export function createVirtualizer(options: VirtualizerOptions): Virtualizer {
	let count = 0;
	let columns = 1;
	let gap = 0;
	let estimate = 1;
	let rows = 0;
	/** Measured size of each item, NaN while unknown; allocated at the first measure. */
	let item_sizes: Float64Array | null = null;
	let row_sizes = new Float64Array(0);
	/** Fenwick tree of row size + gap, 1-based. */
	let tree = new Float64Array(1);
	let top_bit = 1;

	function row_size_of(row: number) {
		if (item_sizes === null) return estimate;
		let size = NaN;
		const end = Math.min(count, (row + 1) * columns);
		for (let i = row * columns; i < end; i++) {
			const measured = item_sizes[i];
			if (measured === measured && !(measured <= size)) size = measured;
		}
		return size === size ? size : estimate;
	}

	function add(row: number, delta: number) {
		for (let i = row + 1; i <= rows; i += i & -i) tree[i] += delta;
	}

	/** Sum of the first `n` rows (size + gap). */
	function prefix(n: number) {
		let sum = 0;
		for (let i = n; i > 0; i -= i & -i) sum += tree[i];
		return sum;
	}

	/** Number of whole rows before `offset`. */
	function rows_before(offset: number) {
		let position = 0;
		let remaining = offset;
		for (let step = top_bit; step > 0; step >>= 1) {
			const next = position + step;
			if (next <= rows && tree[next] <= remaining) {
				position = next;
				remaining -= tree[next];
			}
		}
		return position;
	}

	function reset(next: VirtualizerOptions, known?: (index: number) => number | undefined) {
		count = Math.max(0, Math.floor(next.count));
		columns = Math.max(1, Math.floor(next.columns ?? 1));
		gap = Math.max(0, next.gap ?? 0);
		estimate = Math.max(1, next.estimateSize);
		rows = Math.ceil(count / columns);
		item_sizes = null;
		if (known) {
			for (let i = 0; i < count; i++) {
				const size = known(i);
				if (size !== undefined) (item_sizes ??= new Float64Array(count).fill(NaN))[i] = size;
			}
		}
		row_sizes = new Float64Array(rows);
		tree = new Float64Array(rows + 1);
		// linear build: each node adds itself to its parent
		for (let r = 0; r < rows; r++) {
			row_sizes[r] = row_size_of(r);
			tree[r + 1] += row_sizes[r] + gap;
			const parent = r + 1 + ((r + 1) & -(r + 1));
			if (parent <= rows) tree[parent] += tree[r + 1];
		}
		top_bit = 1;
		while (top_bit * 2 <= rows) top_bit *= 2;
	}

	const clamp_index = (index: number) => Math.max(0, Math.min(count - 1, Math.floor(index)));
	const total = () => (rows === 0 ? 0 : prefix(rows) - gap);

	reset(options);

	return {
		get count() {
			return count;
		},
		get rows() {
			return rows;
		},
		total,
		offsetOf: (index) => (count === 0 ? 0 : prefix(Math.floor(clamp_index(index) / columns))),
		sizeOf: (index) => (count === 0 ? 0 : row_sizes[Math.floor(clamp_index(index) / columns)]),
		indexAt(offset) {
			if (count === 0) return 0;
			return Math.min(rows - 1, rows_before(Math.max(0, offset))) * columns;
		},
		range(offset, viewport, overscan = 3) {
			if (count === 0) return { start: 0, end: 0 };
			const first = Math.min(rows - 1, rows_before(Math.max(0, offset)));
			const last = Math.min(rows - 1, rows_before(Math.max(0, offset + Math.max(0, viewport) - 1)));
			const start_row = Math.max(0, first - overscan);
			const end_row = Math.min(rows, last + 1 + overscan);
			return { start: start_row * columns, end: Math.min(count, end_row * columns) };
		},
		measure(index, size) {
			if (index < 0 || index >= count || !(size >= 0)) return 0;
			item_sizes ??= new Float64Array(count).fill(NaN);
			if (item_sizes[index] === size) return 0;
			item_sizes[index] = size;
			const row = Math.floor(index / columns);
			const next = row_size_of(row);
			const delta = next - row_sizes[row];
			if (delta !== 0) {
				row_sizes[row] = next;
				add(row, delta);
			}
			return delta;
		},
		measured: (index) =>
			item_sizes !== null && index >= 0 && index < count && item_sizes[index] === item_sizes[index],
		reset,
		offsetFor(index, viewport, current, align = 'nearest') {
			if (count === 0) return 0;
			const start = prefix(Math.floor(clamp_index(index) / columns));
			const size = row_sizes[Math.floor(clamp_index(index) / columns)];
			const max = Math.max(0, total() - viewport);
			let target: number;
			if (align === 'start') target = start;
			else if (align === 'end') target = start + size - viewport;
			else if (align === 'center') target = start + size / 2 - viewport / 2;
			else if (start < current) target = start;
			else if (start + size > current + viewport) target = Math.min(start, start + size - viewport);
			else target = current;
			return Math.max(0, Math.min(max, target));
		}
	};
}
