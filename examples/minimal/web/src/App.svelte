<script lang="ts">
	import { bridge } from './bridge.js';
	import Icon from './Icon.svelte';

	// Driven by SvelteFX.setVisible() in Lua; Escape asks Lua to close and release focus.
	const visible = bridge.visibility();
	// Lua sends only the fields that changed: merge them, at most once per frame.
	const hud = bridge.store('hud:update', { health: 100, armour: 0, speed: 0 }, { mode: 'merge' });

	let name = $state('');
	let reply = $state<string | null>(null);
	let error = $state<string | null>(null);
	let pending = $state(false);

	async function greet(event: SubmitEvent) {
		event.preventDefault();
		pending = true;
		error = null;
		try {
			reply = (await bridge.call('demo:greet', { name })).message;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			pending = false;
		}
	}
</script>

<div class="hud">
	<div class="stat" style:--value="{$hud.health}%">
		<Icon name="heart" />
		<span>{$hud.health}</span>
	</div>
	<div class="stat armour" style:--value="{$hud.armour}%">
		<Icon name="shield" />
		<span>{$hud.armour}</span>
	</div>
	<div class="stat speed">
		<Icon name="gauge" />
		<span>{$hud.speed} km/h</span>
	</div>
</div>

{#if $visible}
	<form class="panel" onsubmit={greet}>
		<header>
			<h1>SvelteFX</h1>
			<button type="button" class="icon" aria-label="Close" onclick={() => visible.close()}>
				<Icon name="x" />
			</button>
		</header>

		<label for="name">Your name</label>
		<div class="row">
			<input id="name" bind:value={name} placeholder="Player" autocomplete="off" />
			<button type="submit" disabled={pending}>
				<Icon name="send" size={16} />
				Ask Lua
			</button>
		</div>

		{#if reply}<p class="reply">{reply}</p>{/if}
		{#if error}<p class="error">{error}</p>{/if}
		<p class="hint">Escape closes the panel and gives the game its controls back.</p>
	</form>
{/if}

<style>
	:global(html, body) {
		margin: 0;
		background: transparent;
		font-family: system-ui, sans-serif;
		color: #f4f4f5;
	}

	.hud {
		position: fixed;
		left: 24px;
		bottom: 24px;
		display: flex;
		gap: 10px;
	}

	.stat {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 64px;
		padding: 6px 10px;
		border-radius: 8px;
		font-variant-numeric: tabular-nums;
		background:
			linear-gradient(90deg, rgb(239 68 68 / 0.45) var(--value, 0%), transparent 0),
			rgb(9 9 11 / 0.75);
	}

	.armour {
		background:
			linear-gradient(90deg, rgb(59 130 246 / 0.45) var(--value, 0%), transparent 0),
			rgb(9 9 11 / 0.75);
	}

	.speed {
		background: rgb(9 9 11 / 0.75);
	}

	.panel {
		position: fixed;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		width: 360px;
		padding: 20px;
		border-radius: 12px;
		background: rgb(24 24 27 / 0.96);
		box-shadow: 0 20px 50px rgb(0 0 0 / 0.5);
	}

	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 16px;
	}

	h1 {
		margin: 0;
		font-size: 18px;
	}

	label {
		display: block;
		margin-bottom: 6px;
		font-size: 13px;
		color: #a1a1aa;
	}

	.row {
		display: flex;
		gap: 8px;
	}

	input {
		flex: 1;
		min-width: 0;
		padding: 8px 10px;
		border: 1px solid #3f3f46;
		border-radius: 8px;
		background: #09090b;
		color: inherit;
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
		opacity: 0.6;
	}

	button.icon {
		padding: 6px;
		background: transparent;
		color: #a1a1aa;
	}

	.reply {
		color: #86efac;
	}

	.error {
		color: #fca5a5;
	}

	.hint {
		margin-bottom: 0;
		font-size: 12px;
		color: #71717a;
	}
</style>
