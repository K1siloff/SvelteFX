<!--
	Renders a `createNotifications()` queue. Screen readers announce new notifications (polite for
	info/success, assertive for warnings and errors). The pointer over a notification pauses its timer.
	Notifications slide in from their side and the others move to their new place, following the
	player's `motionPreference`. Icons: Lucide (ISC license), inlined.
-->
<script lang="ts">
	import { flipFx, slideFx, type SlideFxParams } from '../motion.js';
	import type { Snippet } from 'svelte';
	import type { Notification, Notifications, NotificationType } from '../notifications.js';

	interface Props {
		notifications: Notifications;
		position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top' | 'bottom';
		/** Custom rendering of one notification. */
		item?: Snippet<[Notification, () => void]>;
		class?: string;
	}

	let { notifications, position = 'top-right', item, class: class_name = '' }: Props = $props();

	const ICONS: Record<NotificationType, string[]> = {
		info: ['M12 16v-4', 'M12 8h.01'],
		success: ['m9 12 2 2 4-4'],
		warning: [
			'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3',
			'M12 9v4',
			'M12 17h.01'
		],
		error: ['m15 9-6 6', 'm9 9 6 6']
	};

	const slide = $derived<SlideFxParams>({
		from: position.endsWith('right')
			? 'right'
			: position.endsWith('left')
				? 'left'
				: position === 'top'
					? 'top'
					: 'bottom',
		distance: position === 'top' || position === 'bottom' ? 16 : 24
	});
</script>

<div class="sfx-notifications {position} {class_name}">
	{#each $notifications as notification (notification.id)}
		{@const urgent = notification.type === 'warning' || notification.type === 'error'}
		<div
			class="sfx-notification {notification.type}"
			role={urgent ? 'alert' : 'status'}
			aria-live={urgent ? 'assertive' : 'polite'}
			onpointerenter={() => notifications.pause(notification.id)}
			onpointerleave={() => notifications.resume(notification.id)}
			in:slideFx={slide}
			out:slideFx={slide}
			animate:flipFx
		>
			{#if item}
				{@render item(notification, () => notifications.dismiss(notification.id))}
			{:else}
				<svg class="sfx-notification-icon" viewBox="0 0 24 24" aria-hidden="true">
					{#if notification.type !== 'warning'}<circle cx="12" cy="12" r="10" />{/if}
					{#each ICONS[notification.type] as d (d)}<path {d} />{/each}
				</svg>
				<div class="sfx-notification-body">
					{#if notification.title}<strong>{notification.title}</strong>{/if}
					<span>{notification.message}</span>
				</div>
				<button
					type="button"
					class="sfx-notification-close"
					aria-label="Dismiss"
					onclick={() => notifications.dismiss(notification.id)}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true"
						><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg
					>
				</button>
			{/if}
		</div>
	{/each}
</div>

<style>
	.sfx-notifications {
		position: fixed;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		width: var(--sfx-notification-width, 20rem);
		max-width: calc(100vw - 2rem);
		z-index: var(--sfx-notifications-z, 1100);
		pointer-events: none;
	}

	.top-right {
		top: 1rem;
		right: 1rem;
	}
	.top-left {
		top: 1rem;
		left: 1rem;
	}
	.bottom-right {
		bottom: 1rem;
		right: 1rem;
		flex-direction: column-reverse;
	}
	.bottom-left {
		bottom: 1rem;
		left: 1rem;
		flex-direction: column-reverse;
	}
	.top {
		top: 1rem;
		left: 50%;
		transform: translateX(-50%);
	}
	.bottom {
		bottom: 1rem;
		left: 50%;
		transform: translateX(-50%);
		flex-direction: column-reverse;
	}

	.sfx-notification {
		--color: var(--sfx-info, #3b82f6);
		display: flex;
		align-items: flex-start;
		gap: 0.625rem;
		padding: 0.75rem;
		border-left: 3px solid var(--color);
		border-radius: var(--sfx-radius, 0.5rem);
		background: var(--sfx-surface, #15171c);
		color: var(--sfx-text, #e8eaed);
		box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 0.35);
		pointer-events: auto;
	}

	.success {
		--color: var(--sfx-success, #22c55e);
	}
	.warning {
		--color: var(--sfx-warning, #f59e0b);
	}
	.error {
		--color: var(--sfx-error, #ef4444);
	}

	svg {
		width: 1.25rem;
		height: 1.25rem;
		flex: none;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.sfx-notification-icon {
		color: var(--color);
	}

	.sfx-notification-body {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.sfx-notification-close {
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		opacity: 0.6;
		cursor: pointer;
	}

	.sfx-notification-close:hover {
		opacity: 1;
	}

	.sfx-notification-close svg {
		width: 1rem;
		height: 1rem;
	}
</style>
