<script lang="ts">
	import { link } from '@sveltefx/kit';
	import { list } from '../bridge.js';
	import Icon from '../Icon.svelte';
	import { contacts, router } from '../phone.js';
</script>

<section class="page">
	<h1>Messages</h1>
	{#if $contacts.status === 'error'}
		<p class="error">{String($contacts.error)}</p>
	{:else if !$contacts.data}
		<p class="muted">Loading...</p>
	{:else}
		<ul>
			{#each list($contacts.data) as contact (contact.id)}
				<li>
					<a href={router.path('/messages/:contact', { contact: contact.id })} use:link={router}>
						<span class="avatar"><Icon name="user" size={18} /></span>
						<span class="who"><b>{contact.name}</b><small>{contact.number}</small></span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.page {
		height: 100%;
		overflow: auto;
		padding: 0 14px;
	}

	h1 {
		margin: 12px 4px;
		font-size: 22px;
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	a {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 8px;
		border-radius: 12px;
		color: inherit;
		text-decoration: none;
	}

	a:hover,
	a:focus-visible {
		background: rgb(255 255 255 / 0.08);
	}

	.avatar {
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		border-radius: 50%;
		background: rgb(255 255 255 / 0.15);
	}

	.who {
		display: grid;
	}

	small,
	.muted {
		color: #a1a1aa;
	}

	.error {
		color: #fca5a5;
	}
</style>
