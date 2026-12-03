/**
 * Coalesces work to once per rendered frame.
 *
 * `requestAnimationFrame` is used when it exists; a timeout fallback guarantees the work
 * still runs if frames are throttled (hidden NUI frame, background tab), so state is never
 * stuck waiting for a frame that does not come.
 */
export interface FrameScheduler {
	schedule(task: () => void): void;
	cancel(task: () => void): void;
	/** Runs every scheduled task now. */
	flush(): void;
	dispose(): void;
}

export function create_frame_scheduler(fallback_ms = 50): FrameScheduler {
	const tasks = new Set<() => void>();
	let raf: number | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const has_raf = typeof requestAnimationFrame === 'function';

	function clear() {
		if (raf !== null) cancelAnimationFrame(raf);
		if (timer !== null) clearTimeout(timer);
		raf = timer = null;
	}

	function flush() {
		clear();
		const batch = Array.from(tasks);
		tasks.clear();
		for (const task of batch) task();
	}

	return {
		schedule(task) {
			tasks.add(task);
			if (timer !== null) return;
			if (has_raf) raf = requestAnimationFrame(flush);
			timer = setTimeout(flush, has_raf ? fallback_ms : 0);
		},
		cancel(task) {
			tasks.delete(task);
			if (tasks.size === 0) clear();
		},
		flush,
		dispose() {
			clear();
			tasks.clear();
		}
	};
}
