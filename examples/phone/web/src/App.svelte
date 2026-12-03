<script lang="ts">
	import ErrorBoundary from '@sveltefx/kit/ErrorBoundary.svelte';
	import Notifications from '@sveltefx/kit/Notifications.svelte';
	import RouterView from '@sveltefx/kit/RouterView.svelte';
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import { bridge, list } from './bridge.js';
	import Icon from './Icon.svelte';
	import { contacts, format_time, notifications, router, settings, WALLPAPERS } from './phone.js';

	// Driven by SvelteFX.setVisible() in Lua; Escape asks Lua to close (a dialog takes Escape first).
	const visible = bridge.visibility();

	let now = $state(Date.now());
	onMount(() => {
		const timer = setInterval(() => (now = Date.now()), 1000);
		void contacts.load();
		return () => clearInterval(timer);
	});

	// A message from someone whose conversation is not open becomes a notification.
	onMount(() =>
		bridge.on('messages:new', (message) => {
			if (router.current.params.contact === message.contact) return;
			const name = list($contacts.data).find((c) => c.id === message.contact)?.name;
			notifications.push({ message: `${name ?? message.contact}: ${message.text}`, type: 'info' });
		})
	);

	// Backspace goes back, unless the player is typing.
	function on_keydown(event: KeyboardEvent) {
		if (!$visible || event.key !== 'Backspace' || event.defaultPrevented) return;
		const target = event.target;
		if (target instanceof Element && target.closest('input, textarea, [contenteditable]')) return;
		event.preventDefault();
		void router.back();
	}
</script>

<svelte:window onkeydown={on_keydown} />

<Notifications {notifications} position="top-right" />

{#if $visible}
	<div
		class="phone"
		style:background={WALLPAPERS[$settings.wallpaper]}
		transition:fly={{ y: 80, duration: 200 }}
	>
		<header class="status">
			<span>{format_time(now, $settings.clock24)}</span>
			<span class="title">{String($router.route.meta?.title ?? '')}</span>
			<span>5G</span>
		</header>

		<main class="screen">
			<!-- Lists, the bank and settings stay mounted when left: scroll and inputs are kept.
			     An app that crashes shows Retry inside the phone; the error goes to the F8 console. -->
			<ErrorBoundary {bridge} name="This app" details={import.meta.env.DEV}>
				<RouterView {router} keep={['/messages', '/bank', '/settings']}>
					{#snippet loading()}<p class="center">Loading...</p>{/snippet}
					{#snippet error(failure)}<p class="center error">{String(failure)}</p>{/snippet}
				</RouterView>
			</ErrorBoundary>
		</main>

		<nav class="bar" aria-label="Phone">
			<button
				type="button"
				aria-label="Back"
				disabled={$router.path === '/'}
				onclick={() => router.back()}><Icon name="back" /></button
			>
			<button type="button" aria-label="Home" onclick={() => router.navigate('/')}
				><Icon name="home" /></button
			>
			<button type="button" aria-label="Close" onclick={() => visible.close()}
				><Icon name="x" /></button
			>
		</nav>
	</div>
{/if}

<style>
	:global(html, body) {
		margin: 0;
		background: transparent;
		font-family: system-ui, sans-serif;
		color: #f4f4f5;
	}

	:global(button) {
		font: inherit;
		color: inherit;
		cursor: pointer;
	}

	.phone {
		position: fixed;
		right: 48px;
		bottom: 48px;
		display: grid;
		grid-template-rows: auto 1fr auto;
		width: 330px;
		height: 660px;
		border: 10px solid #09090b;
		border-radius: 44px;
		overflow: hidden;
		box-shadow: 0 30px 60px rgb(0 0 0 / 0.55);
	}

	.status {
		display: flex;
		justify-content: space-between;
		padding: 10px 22px 6px;
		font-size: 13px;
		font-weight: 600;
	}

	.screen {
		position: relative;
		min-height: 0;
		overflow: hidden;
		background: rgb(9 9 11 / 0.35);
	}

	.bar {
		display: flex;
		justify-content: space-around;
		padding: 8px 0 12px;
		background: rgb(9 9 11 / 0.6);
	}

	.bar button {
		display: grid;
		place-items: center;
		width: 44px;
		height: 36px;
		border: 0;
		border-radius: 12px;
		background: transparent;
	}

	.bar button:hover:not(:disabled) {
		background: rgb(255 255 255 / 0.1);
	}

	.bar button:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.center {
		margin: 40% 0 0;
		text-align: center;
		color: #d4d4d8;
	}

	.error {
		color: #fca5a5;
	}
</style>
