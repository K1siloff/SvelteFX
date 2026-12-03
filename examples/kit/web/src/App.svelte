<script lang="ts">
	import {
		createForm,
		createNotifications,
		createState,
		glass,
		kvpStorage,
		motionPreference,
		nuiResource,
		type MotionPreference
	} from '@sveltefx/kit';
	import Dialog from '@sveltefx/kit/Dialog.svelte';
	import KeepAlive from '@sveltefx/kit/KeepAlive.svelte';
	import Menu from '@sveltefx/kit/Menu.svelte';
	import Notifications from '@sveltefx/kit/Notifications.svelte';
	import VirtualList from '@sveltefx/kit/VirtualList.svelte';
	import { onMount } from 'svelte';
	import { bridge, type ShopItem, type Slot } from './bridge.js';
	import Icon from './Icon.svelte';

	// Driven by SvelteFX.setVisible() in Lua; Escape asks Lua to close (a dialog takes Escape first).
	const visible = bridge.visibility();
	const money = bridge.store('money', 0);

	// 2000 slots: Lua sends the whole inventory once, then patches single slots.
	const items = $state<Slot[]>([]);
	const inventory = bridge.sync('inventory:set', items, {
		key: 'slot',
		owned: true,
		coalesce: 'frame'
	});
	bridge.on('inventory:slot', ({ slot, count }) => inventory.patch([slot, 'count'], count));

	// Lua: SvelteFX.send("notify", { message = "...", type = "success" })
	const notifications = createNotifications();
	notifications.listen(bridge, 'notify');

	const shop = nuiResource(bridge, 'shop:list');
	const player = nuiResource(bridge, 'player:info', { staleTime: 10_000 });

	// Saved in the resource KVP (SvelteFX.enableStorage() in client.lua), with undo/redo.
	const settings = createState(
		{ columns: 5, compact: false, motion: 'system' as MotionPreference },
		{
			name: 'settings',
			history: 20,
			persist: { storage: kvpStorage(bridge), key: 'settings', version: 1 }
		}
	);
	const history = settings.history;
	// Dialogs, notifications and lists of the kit follow the player's animation setting.
	$effect(() => motionPreference.set($settings.motion));

	// Both tabs stay mounted (KeepAlive): the shop keeps its selection while settings are open.
	let tab = $state<'shop' | 'settings'>('shop');

	let buying = $state<ShopItem | null>(null);
	let menu_index = $state(0);
	const buy_form = createForm({
		initial: { quantity: 1 },
		validate: ({ quantity }) =>
			Number.isInteger(quantity) && quantity >= 1 && quantity <= 50
				? {}
				: { quantity: ['Between 1 and 50'] },
		onSubmit: async ({ quantity }) => {
			if (!buying) return;
			await bridge.call('shop:buy', { id: buying.id, quantity });
			buying = null;
		}
	});

	function open_buy(item: ShopItem) {
		buy_form.reset({ quantity: 1 });
		buying = item;
	}

	onMount(() => {
		void shop.load();
		void player.load();
	});
</script>

{#if import.meta.env.DEV}
	{#await import('@sveltefx/kit/Devtools.svelte') then { default: Devtools }}
		<Devtools {bridge} />
	{/await}
{/if}

<Notifications {notifications} />

{#if $visible}
	<!-- Frosted glass over the game in FiveM (CSS backdrop-filter cannot blur it). -->
	<main class="panel" class:compact={$settings.compact} use:glass={{ blur: 18 }}>
		<header>
			<h1><Icon name="package" /> Inventory</h1>
			<span class="money"><Icon name="wallet" /> {$money}$</span>
			<button type="button" class="icon" aria-label="Close" onclick={() => visible.close()}
				><Icon name="x" /></button
			>
		</header>

		<section class="inventory" aria-label="Inventory">
			<VirtualList
				{items}
				itemHeight={$settings.compact ? 44 : 64}
				height={360}
				columns={$settings.columns}
				gap={6}
				key={(slot) => slot.slot}
				label="Inventory slots"
			>
				{#snippet children(slot)}
					<div class="slot" class:empty={slot.count === 0}>
						<span class="slot-name">{slot.name}</span>
						<b>{slot.count}</b>
					</div>
				{/snippet}
			</VirtualList>
			<p class="hint">{items.length} slots, only the visible ones are in the page.</p>
		</section>

		<aside>
			<section>
				<h2><Icon name="user" size={16} /> Player</h2>
				{#if $player.status === 'loading'}
					<p class="muted">Loading...</p>
				{:else if $player.status === 'error'}
					<p class="error">{String($player.error)}</p>
				{:else if $player.data}
					<p>{$player.data.name} - {$player.data.health} HP</p>
					<p class="muted">{$player.data.lua}</p>
				{/if}
				<button
					type="button"
					class="ghost"
					disabled={$player.loading}
					onclick={() => player.refresh()}
				>
					<Icon name="refresh" size={14} /> Refresh
				</button>
			</section>

			<div class="tabs" role="tablist" aria-label="Panels">
				<button
					type="button"
					role="tab"
					aria-selected={tab === 'shop'}
					onclick={() => (tab = 'shop')}><Icon name="cart" size={14} /> Shop</button
				>
				<button
					type="button"
					role="tab"
					aria-selected={tab === 'settings'}
					onclick={() => (tab = 'settings')}><Icon name="sliders" size={14} /> Settings</button
				>
			</div>
			<KeepAlive key={tab}>
				{#snippet children(current)}
					{#if current === 'shop'}
						<section>
							<h2><Icon name="cart" size={16} /> Shop</h2>
							{#if $shop.data}
								<Menu
									items={$shop.data}
									bind:selected={menu_index}
									active={buying === null && tab === 'shop'}
									onselect={open_buy}
								>
									{#snippet item(entry, { selected })}
										<span class="shop-item" class:selected
											>{entry.label}<span>{entry.price}$</span></span
										>
									{/snippet}
								</Menu>
								<p class="hint">Arrows and Enter, or the mouse.</p>
							{:else}
								<p class="muted">Loading...</p>
							{/if}
						</section>
					{:else}
						<section>
							<h2><Icon name="sliders" size={16} /> Settings</h2>
							<label>
								Columns
								<input
									type="range"
									min="3"
									max="8"
									value={$settings.columns}
									oninput={(e) => settings.patch({ columns: e.currentTarget.valueAsNumber })}
								/>
								{$settings.columns}
							</label>
							<label>
								<input
									type="checkbox"
									checked={$settings.compact}
									onchange={(e) => settings.patch({ compact: e.currentTarget.checked })}
								/>
								Compact slots
							</label>
							<label>
								Animations
								<select
									value={$settings.motion}
									onchange={(e) =>
										settings.patch({ motion: e.currentTarget.value as MotionPreference })}
								>
									<option value="system">System</option>
									<option value="full">On</option>
									<option value="reduced">Reduced</option>
									<option value="none">Off</option>
								</select>
							</label>
							<div class="row">
								<button
									type="button"
									class="ghost"
									aria-label="Undo"
									disabled={$history.past === 0}
									onclick={() => settings.undo()}
								>
									<Icon name="undo" size={14} />
								</button>
								<button
									type="button"
									class="ghost"
									aria-label="Redo"
									disabled={$history.future === 0}
									onclick={() => settings.redo()}
								>
									<Icon name="redo" size={14} />
								</button>
							</div>
						</section>
					{/if}
				{/snippet}
			</KeepAlive>
		</aside>
	</main>
{/if}

<Dialog open={buying !== null} title="Buy {buying?.label}" onclose={() => (buying = null)}>
	<form id="buy" onsubmit={(e) => buy_form.submit(e)}>
		<label>
			Quantity
			<input
				type="number"
				min="1"
				max="50"
				value={$buy_form.values.quantity}
				oninput={(e) => buy_form.set('quantity', e.currentTarget.valueAsNumber)}
				onblur={() => buy_form.touch('quantity')}
			/>
		</label>
		{#each $buy_form.shown.quantity ?? [] as message (message)}<p class="error">{message}</p>{/each}
		{#if buying}<p class="muted">
				Total: {(buying.price * ($buy_form.values.quantity || 0)).toFixed(0)}$
			</p>{/if}
		{#if $buy_form.submitError}<p class="error">{($buy_form.submitError as Error).message}</p>{/if}
	</form>
	{#snippet actions()}
		<button type="button" class="ghost" onclick={() => (buying = null)}>Cancel</button>
		<button type="submit" form="buy" disabled={$buy_form.submitting}>Buy</button>
	{/snippet}
</Dialog>

<style>
	:global(html, body) {
		margin: 0;
		background: transparent;
		font-family: system-ui, sans-serif;
		color: #f4f4f5;
	}

	.panel {
		position: fixed;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		display: grid;
		grid-template-columns: 1fr 260px;
		grid-template-rows: auto 1fr;
		gap: 16px;
		width: min(900px, 94vw);
		padding: 20px;
		border-radius: 12px;
		background: rgb(24 24 27 / 0.96);
		box-shadow: 0 20px 50px rgb(0 0 0 / 0.5);
	}

	/* In FiveM, once the glass engine draws the game behind it, the panel lets it through. */
	:global(html.lg-fivem.lg-active) .panel {
		background: rgb(24 24 27 / 0.68);
	}

	header {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 12px;
	}

	h1,
	h2 {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
	}

	h1 {
		flex: 1;
		font-size: 18px;
	}

	h2 {
		margin-bottom: 8px;
		font-size: 14px;
		color: #d4d4d8;
	}

	.money {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-variant-numeric: tabular-nums;
		color: #86efac;
	}

	.slot {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		height: 100%;
		box-sizing: border-box;
		padding: 6px 8px;
		border-radius: 8px;
		background: #27272a;
		font-size: 12px;
	}

	.compact .slot {
		flex-direction: row;
		align-items: center;
	}

	.slot.empty {
		opacity: 0.4;
	}

	.slot-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: #d4d4d8;
	}

	.tabs {
		display: flex;
		gap: 6px;
	}

	.tabs button {
		flex: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		background: rgb(255 255 255 / 0.06);
		color: inherit;
	}

	.tabs button[aria-selected='true'] {
		background: #2563eb;
	}

	aside {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	aside section {
		padding: 12px;
		border-radius: 10px;
		background: #18181b;
	}

	aside p {
		margin: 4px 0;
	}

	.shop-item {
		display: flex;
		justify-content: space-between;
	}

	.shop-item span {
		color: #a1a1aa;
	}

	.shop-item.selected span {
		color: #fdba74;
	}

	label {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 6px 0;
		font-size: 13px;
	}

	.row {
		display: flex;
		gap: 6px;
	}

	button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 8px 12px;
		border: 0;
		border-radius: 8px;
		background: #f97316;
		color: #09090b;
		font-weight: 600;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.5;
		cursor: default;
	}

	button.ghost {
		padding: 6px 10px;
		background: #27272a;
		color: #e4e4e7;
	}

	button.icon {
		padding: 6px;
		background: transparent;
		color: #a1a1aa;
	}

	input[type='number'] {
		width: 80px;
		padding: 6px 8px;
		border: 1px solid #3f3f46;
		border-radius: 8px;
		background: #09090b;
		color: inherit;
	}

	.hint,
	.muted {
		font-size: 12px;
		color: #71717a;
	}

	.error {
		color: #fca5a5;
		font-size: 13px;
	}

	:global(.sfx-menu) {
		--sfx-menu-width: 100%;
		--sfx-surface: transparent;
	}
</style>
