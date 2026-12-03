/** Stands for a library (the kit's notifications...) that schedules its own work. */
export function later(fn: () => void, ms: number) {
	return setTimeout(fn, ms);
}
