<script lang="ts">
	import { fadeFx, motion, slideFx } from '@sveltefx/kit';
	import { bridge, location, status, units, vehicle } from './bridge.js';
	import Compass from './Compass.svelte';
	import Icon from './Icon.svelte';
	import Ring from './Ring.svelte';
	import Speedometer from './Speedometer.svelte';

	// Shown by Lua (`SvelteFX.setVisible`), hidden in the pause menu and with /hud. The HUD never
	// takes the focus, so Escape belongs to the game.
	const visible = bridge.visibility({ closeKeys: [] });

	// CSS transitions of the rings and gauges follow the player's animation setting too
	const ease = $derived($motion === 'none' ? 0 : 200);
</script>

{#if $visible}
	<div class="hud" data-motion={$motion} style:--hud-ease="{ease}ms" transition:fadeFx>
		<div class="top">
			<Compass location={$location} />
		</div>

		<div class="status">
			<Ring value={$status.health} icon="heart" label="Health" color="#ef4444" />
			{#if $status.armour > 0}
				<Ring value={$status.armour} icon="shield" label="Armour" color="#3b82f6" />
			{/if}
			{#if $status.oxygen >= 0}
				<Ring value={$status.oxygen} icon="waves" label="Oxygen" color="#22d3ee" low={30} />
			{/if}
			<span
				class="voice"
				class:talking={$status.talking}
				role="img"
				aria-label={$status.talking ? 'Talking' : 'Silent'}
			>
				<Icon name="mic" size={18} />
			</span>
		</div>

		{#if $vehicle}
			<div class="vehicle" in:slideFx={{ from: 'right' }} out:slideFx={{ from: 'right' }}>
				<Speedometer vehicle={$vehicle} units={$units} />
			</div>
		{/if}
	</div>
{/if}

<style>
	:global(html, body) {
		margin: 0;
		height: 100%;
		background: transparent;
		overflow: hidden;
		font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
		color: #f3f4f6;
		user-select: none;
	}

	/* in a browser only: something to read the HUD against */
	:global(html.browser body) {
		background:
			radial-gradient(circle at 30% 20%, #3f6212 0, transparent 45%),
			linear-gradient(160deg, #1e293b, #0f172a 60%, #422006);
	}

	.hud {
		position: fixed;
		inset: 0;
		pointer-events: none;
		text-shadow: 0 1px 2px rgb(0 0 0 / 0.7);
	}

	.top {
		position: absolute;
		top: 16px;
		left: 50%;
		transform: translateX(-50%);
	}

	/* right of the minimap, which takes about 16% of a 16:9 screen */
	.status {
		position: absolute;
		left: calc(16.5vw + 12px);
		bottom: 2.2vh;
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.voice {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.45);
		color: rgb(255 255 255 / 0.45);
		transition: color var(--hud-ease) ease-out;
	}

	.voice.talking {
		color: #4ade80;
		box-shadow: 0 0 0 2px #4ade80;
	}

	.vehicle {
		position: absolute;
		right: 28px;
		bottom: 24px;
	}
</style>
