<script lang="ts">
	import { createForm } from '@sveltefx/kit';
	import Dialog from '@sveltefx/kit/Dialog.svelte';
	import Portal from '@sveltefx/kit/Portal.svelte';
	import { onMount } from 'svelte';
	import { bridge, list, type Transaction } from '../bridge.js';
	import Icon from '../Icon.svelte';
	import { account, contacts, format_time, notifications, settings } from '../phone.js';

	let transferring = $state(false);
	const balance = $derived($account.data?.balance ?? 0);

	onMount(() => void account.load());

	const transfer = createForm({
		initial: { to: '', amount: 0 },
		validate: ({ to, amount }) => ({
			to: list($contacts.data).some((c) => c.number === to) ? undefined : ['Unknown number'],
			amount:
				Number.isInteger(amount) && amount >= 1
					? amount <= balance
						? undefined
						: [`${balance}$ available`]
					: ['A whole number above 0']
		}),
		onSubmit: async ({ to, amount }) => {
			transferring = false;
			const name = list($contacts.data).find((c) => c.number === to)?.name ?? to;
			// The balance and the line change at once; Lua's answer replaces them, a refusal undoes them.
			const pending: Transaction = {
				id: -Date.now(),
				label: `Transfer to ${name}`,
				amount: -amount,
				time: Date.now()
			};
			try {
				await account.optimistic(
					(data) => ({
						number: data?.number ?? '',
						balance: (data?.balance ?? 0) - amount,
						history: [pending, ...list(data?.history)]
					}),
					() => bridge.call('bank:transfer', { to, amount }),
					{
						commit: (result, data) => ({
							...data,
							balance: result.balance,
							history: list(data.history).map((t) => (t === pending ? result.transaction : t))
						})
					}
				);
				notifications.push({ message: `Sent ${amount}$ to ${name}`, type: 'success' });
			} catch (error) {
				notifications.push({ message: (error as Error).message, type: 'error' });
			}
		}
	});

	function open_transfer(to = '') {
		transfer.reset({ to, amount: 0 });
		transferring = true;
	}
</script>

<section class="page">
	<h1>Bank</h1>
	<div class="card">
		<small>{$account.data?.number ?? '...'}</small>
		<strong class:updating={$account.loading}>{balance.toLocaleString('en-US')}$</strong>
		<button type="button" onclick={() => open_transfer()}
			><Icon name="out" size={16} /> Transfer</button
		>
	</div>

	<h2>Activity</h2>
	{#if $account.status === 'error'}
		<p class="error">{String($account.error)}</p>
	{/if}
	<ul>
		{#each list($account.data?.history) as line (line.id)}
			<li class:pending={line.id < 0}>
				<Icon name={line.amount < 0 ? 'out' : 'in'} size={16} />
				<span class="label">{line.label}</span>
				<span class="amount" class:negative={line.amount < 0}>{line.amount}$</span>
				<small>{line.id < 0 ? 'Processing...' : format_time(line.time, $settings.clock24)}</small>
			</li>
		{:else}
			<li class="empty">No transaction yet.</li>
		{/each}
	</ul>
</section>

<!-- The phone is a transformed box with overflow hidden: the dialog renders in <body>. -->
<Portal>
	<Dialog open={transferring} title="Transfer" onclose={() => (transferring = false)}>
		<form id="transfer" onsubmit={(e) => transfer.submit(e)}>
			<label>
				To
				<select
					value={$transfer.values.to}
					onchange={(e) => transfer.set('to', e.currentTarget.value)}
					onblur={() => transfer.touch('to')}
				>
					<option value="" disabled>Choose a contact</option>
					{#each list($contacts.data) as contact (contact.id)}
						<option value={contact.number}>{contact.name} ({contact.number})</option>
					{/each}
				</select>
			</label>
			{#each $transfer.shown.to ?? [] as message (message)}<p class="error">{message}</p>{/each}
			<label>
				Amount
				<input
					type="number"
					min="1"
					value={$transfer.values.amount || ''}
					oninput={(e) => transfer.set('amount', e.currentTarget.valueAsNumber || 0)}
					onblur={() => transfer.touch('amount')}
				/>
			</label>
			{#each $transfer.shown.amount ?? [] as message (message)}<p class="error">{message}</p>{/each}
		</form>
		{#snippet actions()}
			<button type="button" class="ghost" onclick={() => (transferring = false)}>Cancel</button>
			<button type="submit" form="transfer" disabled={$transfer.submitting}>Send</button>
		{/snippet}
	</Dialog>
</Portal>

<style>
	.page {
		height: 100%;
		overflow: auto;
		padding: 0 14px 14px;
	}

	h1 {
		margin: 12px 4px;
		font-size: 22px;
	}

	h2 {
		margin: 16px 4px 6px;
		font-size: 14px;
		color: #d4d4d8;
	}

	.card {
		display: grid;
		gap: 6px;
		padding: 16px;
		border-radius: 18px;
		background: linear-gradient(135deg, #1d4ed8, #0f172a);
	}

	.card strong {
		font-size: 30px;
		transition: opacity 0.2s;
	}

	.card strong.updating {
		opacity: 0.7;
	}

	.card button {
		justify-self: start;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border: 0;
		border-radius: 10px;
		background: rgb(255 255 255 / 0.18);
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: 2px 10px;
		padding: 8px 6px;
		border-bottom: 1px solid rgb(255 255 255 / 0.08);
	}

	li small {
		grid-column: 2 / 4;
		color: #a1a1aa;
		font-size: 11px;
	}

	li.pending {
		opacity: 0.6;
	}

	li.empty {
		display: block;
		color: #a1a1aa;
	}

	.amount.negative {
		color: #fca5a5;
	}

	label {
		display: grid;
		gap: 4px;
		margin-bottom: 8px;
	}

	select,
	input {
		padding: 8px;
		border: 1px solid #3f3f46;
		border-radius: 8px;
		background: #18181b;
		color: inherit;
		font: inherit;
	}

	.error {
		margin: 0 0 8px;
		color: #fca5a5;
		font-size: 13px;
	}

	button[form],
	.ghost {
		padding: 8px 14px;
		border: 0;
		border-radius: 8px;
		background: #2563eb;
	}

	.ghost {
		background: transparent;
	}
</style>
