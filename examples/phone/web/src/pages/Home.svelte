<script lang="ts">
	import { link } from '@sveltefx/kit';
	import Icon from '../Icon.svelte';
	import { router } from '../phone.js';

	const apps = [
		{ path: '/messages', label: 'Messages', icon: 'message', color: '#22c55e' },
		{ path: '/bank', label: 'Bank', icon: 'bank', color: '#3b82f6' },
		{ path: '/settings', label: 'Settings', icon: 'settings', color: '#71717a' }
	] as const;
</script>

<nav class="apps" aria-label="Apps">
	{#each apps as app (app.path)}
		<a href={app.path} use:link={router}>
			<span class="icon" style:background={app.color}><Icon name={app.icon} size={26} /></span>
			{app.label}
		</a>
	{/each}
</nav>

<style>
	.apps {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 18px 8px;
		padding: 28px 18px;
	}

	a {
		display: grid;
		justify-items: center;
		gap: 6px;
		color: inherit;
		font-size: 12px;
		text-decoration: none;
	}

	.icon {
		display: grid;
		place-items: center;
		width: 58px;
		height: 58px;
		border-radius: 16px;
		box-shadow: 0 6px 16px rgb(0 0 0 / 0.3);
	}

	a:focus-visible .icon {
		outline: 2px solid #fff;
		outline-offset: 2px;
	}
</style>
