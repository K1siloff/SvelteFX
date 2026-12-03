export interface VirtualInput {
	/** Number of items. */
	count: number;
	/** Height of one item (one row of a grid), in px. */
	itemHeight: number;
	/** Height of the visible area, in px. */
	viewport: number;
	scrollTop: number;
	/** Extra rows rendered above and below the visible area. Default `3`. */
	overscan?: number;
	/** Items per row (inventory grids). Default `1`. */
	columns?: number;
	/** Space between rows, in px. Default `0`. */
	gap?: number;
}

export interface VirtualRange {
	/** First rendered item index. */
	start: number;
	/** Index after the last rendered item. */
	end: number;
	/** Space before the first rendered row, in px. */
	paddingTop: number;
	/** Space after the last rendered row, in px. */
	paddingBottom: number;
	/** Height of the whole list, in px. */
	totalHeight: number;
}

/** Which items a virtual list or grid renders for a scroll position. Pure, cheap: call it on every scroll. */
export function virtualRange(input: VirtualInput): VirtualRange {
	const columns = Math.max(1, Math.floor(input.columns ?? 1));
	const gap = Math.max(0, input.gap ?? 0);
	const overscan = Math.max(0, Math.floor(input.overscan ?? 3));
	const count = Math.max(0, Math.floor(input.count));
	const rows = Math.ceil(count / columns);
	const row_height = Math.max(1, input.itemHeight + gap);
	const total_height = rows === 0 ? 0 : rows * row_height - gap;

	const scroll = Math.max(0, input.scrollTop);
	const first_row = Math.max(0, Math.min(rows, Math.floor(scroll / row_height) - overscan));
	const last_row = Math.max(
		first_row,
		Math.min(rows, Math.ceil((scroll + Math.max(0, input.viewport)) / row_height) + overscan)
	);

	const padding_top = first_row * row_height;
	const rendered = last_row - first_row;
	const rendered_height =
		rendered === 0 ? 0 : rendered * row_height - (last_row === rows ? gap : 0);

	return {
		start: first_row * columns,
		end: Math.min(count, last_row * columns),
		paddingTop: padding_top,
		paddingBottom: Math.max(0, total_height - padding_top - rendered_height),
		totalHeight: total_height
	};
}

/** `scrollTop` that shows item `index`: at the top (`'start'`) or only if needed (`'nearest'`). */
export function scrollTopFor(
	index: number,
	input: Omit<VirtualInput, 'scrollTop' | 'count'> & { scrollTop?: number },
	align: 'start' | 'nearest' = 'nearest'
): number {
	const columns = Math.max(1, Math.floor(input.columns ?? 1));
	const row_height = Math.max(1, input.itemHeight + Math.max(0, input.gap ?? 0));
	const top = Math.floor(Math.max(0, index) / columns) * row_height;
	if (align === 'start') return top;
	const current = input.scrollTop ?? 0;
	if (top < current) return top;
	const bottom = top + input.itemHeight;
	if (bottom > current + input.viewport) return bottom - input.viewport;
	return current;
}
