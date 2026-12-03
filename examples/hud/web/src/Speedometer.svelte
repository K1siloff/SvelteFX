<!--
	Speed, revs, gear, fuel and engine state. Lua sends the speed every tick; the number eases
	between two values (Tween) instead of jumping, unless the player turned animations off.
-->
<script lang="ts">
	import { motionDuration } from '@sveltefx/kit';
	import { Tween } from 'svelte/motion';
	import type { Units, Vehicle } from './bridge.js';
	import Icon from './Icon.svelte';

	let { vehicle, units }: { vehicle: Partial<Vehicle>; units: Units } = $props();

	const factor = $derived(units === 'mph' ? 2.236936 : 3.6);
	const speed = Tween.of(() => (vehicle.speed ?? 0) * factor, {
		duration: () => motionDuration(120)
	});
	const rpm = $derived(Math.min(1, Math.max(0, vehicle.rpm ?? 0)));
	const gear = $derived(
		vehicle.gear === 0 ? ((vehicle.speed ?? 0) > 0.5 ? 'R' : 'N') : String(vehicle.gear ?? 'N')
	);
	const fuel = $derived(vehicle.fuel ?? -1);
	const engine = $derived(vehicle.engine ?? 100);

	// revs arc: 270 degrees, opening at the bottom
	const R = 64;
	const ARC = 2 * Math.PI * R * 0.75;
</script>

<section class="speedometer" aria-label="Vehicle">
	<svg class="gauge" viewBox="0 0 160 160" aria-hidden="true">
		<circle class="track" cx="80" cy="80" r={R} stroke-dasharray="{ARC} 1000" />
		<circle
			class="revs"
			class:redline={rpm > 0.88}
			cx="80"
			cy="80"
			r={R}
			stroke-dasharray="{ARC * rpm} 1000"
		/>
	</svg>
	<div class="readout">
		<strong>{Math.round(speed.current)}</strong>
		<span class="unit">{units === 'mph' ? 'mph' : 'km/h'}</span>
		<span class="gear" aria-label="Gear">{gear}</span>
	</div>
	<div class="bottom">
		{#if fuel >= 0}
			<div class="fuel" class:low={fuel < 15} aria-label="Fuel {Math.round(fuel)}%">
				<Icon name="fuel" size={14} />
				<div class="bar"><div style:width="{fuel}%"></div></div>
			</div>
		{/if}
		{#if engine < 40}
			<span class="engine" role="img" aria-label="Engine damaged"
				><Icon name="alert" size={16} /></span
			>
		{/if}
	</div>
</section>

<style>
	.speedometer {
		position: relative;
		width: 180px;
		height: 180px;
	}

	.gauge {
		position: absolute;
		inset: 10px;
		transform: rotate(135deg);
	}

	.gauge circle {
		fill: none;
		stroke-width: 8;
		stroke-linecap: round;
	}

	.track {
		stroke: rgb(255 255 255 / 0.12);
	}

	.revs {
		stroke: #e5e7eb;
		transition:
			stroke-dasharray var(--hud-ease, 120ms) linear,
			stroke 0.2s;
	}

	.revs.redline {
		stroke: #ef4444;
	}

	.readout {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		line-height: 1;
	}

	strong {
		font-size: 48px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.unit {
		margin-top: 4px;
		font-size: 12px;
		opacity: 0.7;
		text-transform: uppercase;
	}

	.gear {
		margin-top: 10px;
		padding: 2px 8px;
		border-radius: 6px;
		background: rgb(255 255 255 / 0.12);
		font-weight: 700;
	}

	.bottom {
		position: absolute;
		left: 50%;
		bottom: 2px;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.fuel {
		display: flex;
		align-items: center;
		gap: 6px;
		color: #fbbf24;
	}

	.fuel.low {
		color: #ef4444;
	}

	.bar {
		width: 64px;
		height: 5px;
		border-radius: 3px;
		background: rgb(255 255 255 / 0.15);
		overflow: hidden;
	}

	.bar div {
		height: 100%;
		background: currentColor;
	}

	.engine {
		display: grid;
		color: #f97316;
	}
</style>
