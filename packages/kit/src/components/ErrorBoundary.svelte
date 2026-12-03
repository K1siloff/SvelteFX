<!--
	Catches what its children throw while rendering or updating (`<svelte:boundary>`), shows a
	fallback with a Retry button instead of an empty page, and reports the error through the
	bridge: to `onError`, and to the F8 console when `bridge.forwardErrors()` is on.
	Icon: Lucide (ISC license), inlined.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Bridge } from '@sveltefx/fivem-bridge';

	interface Props {
		/** Where to report the error. Without it the error is only shown. */
		bridge?: Pick<Bridge, 'reportError'>;
		/** Name in the report and the default fallback, e.g. the screen. */
		name?: string;
		/** Shows the error message in the default fallback (handy in development). */
		details?: boolean;
		children: Snippet;
		/** Replaces the default fallback; `reset` renders the children again. */
		fallback?: Snippet<[error: unknown, reset: () => void]>;
		onerror?: (error: unknown, reset: () => void) => void;
		class?: string;
	}

	let {
		bridge,
		name = '',
		details = false,
		children,
		fallback,
		onerror,
		class: class_name = ''
	}: Props = $props();

	function handle(error: unknown, reset: () => void) {
		bridge?.reportError(error, { kind: 'component', name });
		onerror?.(error, reset);
	}

	const describe = (error: unknown) =>
		error instanceof Error ? `${error.name}: ${error.message}` : String(error);
</script>

<svelte:boundary onerror={handle}>
	{@render children()}

	{#snippet failed(error, reset)}
		{#if fallback}
			{@render fallback(error, reset)}
		{:else}
			<div class="sfx-error {class_name}" role="alert">
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
					<path d="M12 9v4" />
					<path d="M12 17h.01" />
				</svg>
				<p class="sfx-error-title">{name ? `${name} stopped working` : 'Something went wrong'}</p>
				{#if details}<p class="sfx-error-details">{describe(error)}</p>{/if}
				<button type="button" onclick={reset}>Retry</button>
			</div>
		{/if}
	{/snippet}
</svelte:boundary>

<style>
	.sfx-error {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		padding: 1.25rem;
		border-radius: var(--sfx-radius, 0.5rem);
		background: var(--sfx-surface, #15171c);
		color: var(--sfx-text, #e8eaed);
		text-align: center;
	}

	svg {
		width: 1.75rem;
		height: 1.75rem;
		fill: none;
		stroke: var(--sfx-error, #ef4444);
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	p {
		margin: 0;
	}

	.sfx-error-title {
		font-weight: 600;
	}

	.sfx-error-details {
		max-width: 32rem;
		font-family: ui-monospace, monospace;
		font-size: 0.8rem;
		opacity: 0.75;
		overflow-wrap: anywhere;
	}

	button {
		margin-top: 0.25rem;
		padding: 0.4rem 1rem;
		border: 0;
		border-radius: var(--sfx-radius, 0.5rem);
		background: var(--sfx-accent, #3b82f6);
		color: #fff;
		cursor: pointer;
	}
</style>
