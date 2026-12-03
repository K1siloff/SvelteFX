<script lang="ts">
	import { nuiResource } from '@sveltefx/kit';
	import VirtualList from '@sveltefx/kit/VirtualList.svelte';
	import { bridge, list, type Message } from '../bridge.js';
	import Icon from '../Icon.svelte';
	import { contacts, format_time, notifications, settings } from '../phone.js';

	let { params }: { params: { contact: string } } = $props();

	const thread = nuiResource(bridge, 'messages:list', { keepPrevious: false });
	const contact = $derived(list($contacts.data).find((c) => c.id === params.contact));
	const messages = $derived(list($thread.data));

	let draft = $state('');

	$effect(() => {
		void thread.load({ contact: params.contact });
	});

	// Replies from Lua for this conversation are added to the list as they arrive.
	$effect(() => {
		const current = params.contact;
		return bridge.on('messages:new', (message) => {
			if (message.contact === current) thread.mutate((list) => [...(list ?? []), message]);
		});
	});

	async function send(event: SubmitEvent) {
		event.preventDefault();
		const text = draft.trim();
		if (text === '') return;
		draft = '';
		// Shown at once, replaced by Lua's copy when it answers, removed if Lua refuses.
		const pending: Message = {
			id: -Date.now(),
			contact: params.contact,
			from: 'me',
			text,
			time: Date.now()
		};
		try {
			await thread.optimistic(
				(list) => [...(list ?? []), pending],
				() => bridge.call('messages:send', { contact: params.contact, text }),
				{ commit: (sent, list) => list.map((m) => (m === pending ? sent : m)) }
			);
		} catch (error) {
			draft = text;
			notifications.push({ message: (error as Error).message, type: 'error' });
		}
	}
</script>

<section class="page">
	<h1>{contact?.name ?? params.contact}</h1>
	<!-- Starts at the newest message and stays there as messages arrive, unless the player scrolls
	     up; each bubble is measured, so long messages take the room they need. -->
	<div class="thread" aria-live="polite">
		<VirtualList
			items={messages}
			reverse
			estimateSize={44}
			gap={6}
			key={(message) => message.id}
			class="messages"
			label="Messages"
		>
			{#snippet children(message)}
				<div class="bubble" class:me={message.from === 'me'} class:pending={message.id < 0}>
					<p>{message.text}</p>
					<small
						>{message.id < 0 ? 'Sending...' : format_time(message.time, $settings.clock24)}</small
					>
				</div>
			{/snippet}
			{#snippet empty()}
				<p class="empty">{$thread.loading ? 'Loading...' : 'No message yet.'}</p>
			{/snippet}
		</VirtualList>
	</div>
	<form onsubmit={send}>
		<input
			bind:value={draft}
			placeholder="Message"
			aria-label="Message to {contact?.name ?? params.contact}"
			maxlength="500"
		/>
		<button type="submit" aria-label="Send" disabled={draft.trim() === ''}
			><Icon name="send" size={16} /></button
		>
	</form>
</section>

<style>
	.page {
		display: grid;
		grid-template-rows: auto 1fr auto;
		height: 100%;
	}

	h1 {
		margin: 10px 18px;
		font-size: 18px;
	}

	.thread {
		min-height: 0;
	}

	.thread :global(.messages) {
		box-sizing: border-box;
		height: 100%;
		padding: 4px 12px;
	}

	.bubble {
		width: fit-content;
		max-width: 78%;
		padding: 6px 10px;
		border-radius: 14px;
		background: rgb(255 255 255 / 0.14);
	}

	.bubble.me {
		margin-left: auto;
		background: #2563eb;
	}

	.bubble.pending {
		opacity: 0.6;
	}

	.empty {
		margin: 12px 0;
		color: #a1a1aa;
		text-align: center;
	}

	p {
		margin: 0;
		overflow-wrap: anywhere;
	}

	small {
		font-size: 10px;
		opacity: 0.7;
	}

	form {
		display: flex;
		gap: 6px;
		padding: 8px 10px;
	}

	input {
		flex: 1;
		min-width: 0;
		padding: 8px 12px;
		border: 0;
		border-radius: 18px;
		background: rgb(255 255 255 / 0.12);
		color: inherit;
		font: inherit;
	}

	form button {
		display: grid;
		place-items: center;
		width: 36px;
		border: 0;
		border-radius: 50%;
		background: #2563eb;
	}

	form button:disabled {
		opacity: 0.4;
		cursor: default;
	}
</style>
