import type { Bridge, BridgeContract, EventName } from '@sveltefx/fivem-bridge';
import { create_store, type ReadableValue } from './store.js';

export type NotificationType = 'info' | 'success' | 'warning' | 'error';

export interface NotificationInput {
	message: string;
	title?: string;
	type?: NotificationType;
	/** Milliseconds before it disappears. `0` keeps it until dismissed. Default: the queue's `duration`. */
	duration?: number;
	/** A notification with the same id replaces the previous one instead of stacking. */
	id?: string;
}

export interface Notification extends Required<Omit<NotificationInput, 'title'>> {
	title?: string;
	createdAt: number;
}

export interface NotificationsOptions {
	/** Most notifications shown at once; the oldest leave first. Default `5`. */
	max?: number;
	/** Default duration, ms. Default `4000`. */
	duration?: number;
}

export interface Notifications extends ReadableValue<readonly Notification[]> {
	/** Shows a notification and returns its id. */
	push(input: NotificationInput | string): string;
	dismiss(id: string): void;
	clear(): void;
	/** Pauses the timer of a notification (pointer over it) until `resume`. */
	pause(id: string): void;
	resume(id: string): void;
	/** Shows the notifications Lua sends with `SvelteFX.send(name, { message = ..., type = ... })`. */
	listen<C extends BridgeContract>(bridge: Bridge<C>, name: EventName<C>): () => void;
	dispose(): void;
}

/** Queue of toasts with timers, replacement by id and a limit. Render it with `Notifications.svelte`. */
export function createNotifications(options: NotificationsOptions = {}): Notifications {
	const max = Math.max(1, options.max ?? 5);
	const default_duration = options.duration ?? 4000;
	const list = create_store<readonly Notification[]>([]);
	const timers = new Map<
		string,
		{ timer: ReturnType<typeof setTimeout> | null; left: number; started: number }
	>();
	let next_id = 1;

	function stop_timer(id: string) {
		const entry = timers.get(id);
		if (entry?.timer != null) clearTimeout(entry.timer);
		timers.delete(id);
	}

	function start_timer(id: string, ms: number) {
		if (ms <= 0) return;
		timers.set(id, { timer: setTimeout(() => dismiss(id), ms), left: ms, started: Date.now() });
	}

	function dismiss(id: string) {
		stop_timer(id);
		const now = list.current;
		if (now.some((n) => n.id === id)) list.set(now.filter((n) => n.id !== id));
	}

	function push(input: NotificationInput | string): string {
		const value = typeof input === 'string' ? { message: input } : input;
		const id = value.id ?? `n${next_id++}`;
		const notification: Notification = {
			id,
			message: value.message,
			title: value.title,
			type: value.type ?? 'info',
			duration: value.duration ?? default_duration,
			createdAt: Date.now()
		};
		stop_timer(id);
		let next = list.current.filter((n) => n.id !== id);
		next = [...next, notification];
		while (next.length > max) {
			stop_timer(next[0].id);
			next = next.slice(1);
		}
		list.set(next);
		start_timer(id, notification.duration);
		return id;
	}

	return {
		subscribe: list.subscribe,
		get current() {
			return list.current;
		},
		push,
		dismiss,
		clear() {
			for (const id of Array.from(timers.keys())) stop_timer(id);
			list.set([]);
		},
		pause(id) {
			const entry = timers.get(id);
			if (entry === undefined || entry.timer === null) return;
			clearTimeout(entry.timer);
			entry.timer = null;
			entry.left -= Date.now() - entry.started;
		},
		resume(id) {
			const entry = timers.get(id);
			if (entry === undefined || entry.timer !== null) return;
			entry.started = Date.now();
			entry.timer = setTimeout(() => dismiss(id), Math.max(0, entry.left));
		},
		listen(bridge, name) {
			return bridge.on(name, (data: unknown) => {
				if (typeof data === 'string') push(data);
				else if (
					data !== null &&
					typeof data === 'object' &&
					typeof (data as NotificationInput).message === 'string'
				) {
					push(data as NotificationInput);
				}
			});
		},
		dispose() {
			for (const id of Array.from(timers.keys())) stop_timer(id);
		}
	};
}
