<!--
	Modal dialog: focus moved inside and trapped, given back on close, Escape and backdrop close it.
	Keys are read on the window in the capture phase, so they are handled even when the focus left
	the dialog (a button disabled while submitting). Escape is marked handled (preventDefault): the
	NUI (`bridge.visibility()`) and menus ignore it. With nested dialogs only the top one reacts.
	It fades and grows in, following the player's `motionPreference`; while it fades out it takes
	no clicks.
-->
<script module lang="ts">
	const open_dialogs: object[] = [];
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { focusTrap, focusableElements } from '../focus.js';
	import { fadeFx, popFx } from '../motion.js';

	interface Props {
		open?: boolean;
		title?: string;
		/** Accessible name when there is no visible title. */
		label?: string;
		closeOnEscape?: boolean;
		closeOnBackdrop?: boolean;
		onclose?: () => void;
		children?: Snippet;
		actions?: Snippet;
		class?: string;
	}

	let {
		open = $bindable(false),
		title,
		label,
		closeOnEscape = true,
		closeOnBackdrop = true,
		onclose,
		children,
		actions,
		class: class_name = ''
	}: Props = $props();

	const id = `sfx-dialog-${Math.random().toString(36).slice(2, 10)}`;
	const token = {};
	let panel = $state<HTMLElement>();

	$effect(() => {
		if (!open) return;
		open_dialogs.push(token);
		return () => {
			const index = open_dialogs.lastIndexOf(token);
			if (index !== -1) open_dialogs.splice(index, 1);
		};
	});

	function close() {
		open = false;
		onclose?.();
	}

	function onkeydown(event: KeyboardEvent) {
		if (!open || event.defaultPrevented || open_dialogs.at(-1) !== token) return;
		if (event.key === 'Escape') {
			// Always handled while the dialog is on top, even with closeOnEscape off: never close the NUI.
			event.preventDefault();
			if (closeOnEscape) close();
		} else if (event.key === 'Tab' && panel && !panel.contains(document.activeElement)) {
			event.preventDefault();
			(focusableElements(panel)[0] ?? panel).focus();
		}
	}
</script>

<svelte:window onkeydowncapture={onkeydown} />

{#if open}
	<div
		class="sfx-dialog-backdrop"
		role="presentation"
		in:fadeFx
		out:fadeFx={{ duration: 120 }}
		onclick={(event) => {
			if (closeOnBackdrop && event.target === event.currentTarget) close();
		}}
	>
		<div
			class="sfx-dialog {class_name}"
			role="dialog"
			aria-modal="true"
			aria-labelledby={title ? `${id}-title` : undefined}
			aria-label={title ? undefined : label}
			tabindex="-1"
			bind:this={panel}
			use:focusTrap
			in:popFx
			out:popFx={{ duration: 120 }}
		>
			{#if title}<h2 class="sfx-dialog-title" id="{id}-title">{title}</h2>{/if}
			{@render children?.()}
			{#if actions}<div class="sfx-dialog-actions">{@render actions()}</div>{/if}
		</div>
	</div>
{/if}

<style>
	.sfx-dialog-backdrop {
		position: fixed;
		inset: 0;
		display: grid;
		place-items: center;
		background: var(--sfx-backdrop, rgb(0 0 0 / 0.55));
		z-index: var(--sfx-dialog-z, 1000);
	}

	.sfx-dialog {
		min-width: min(24rem, 90vw);
		max-width: 90vw;
		max-height: 85vh;
		overflow: auto;
		padding: 1.25rem;
		border-radius: var(--sfx-radius, 0.5rem);
		background: var(--sfx-surface, #15171c);
		color: var(--sfx-text, #e8eaed);
		box-shadow: 0 1rem 3rem rgb(0 0 0 / 0.5);
		outline: none;
	}

	.sfx-dialog-title {
		margin: 0 0 0.75rem;
		font-size: 1.1rem;
	}

	.sfx-dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
		margin-top: 1rem;
	}
</style>
