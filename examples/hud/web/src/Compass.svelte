<!--
	Compass strip and location. The strip is one element moved with `transform` (no layout), and
	the heading eases the short way round: 350 to 10 degrees turns 20 degrees, not 340.
-->
<script lang="ts">
	import { motionDuration } from '@sveltefx/kit';
	import { Tween } from 'svelte/motion';
	import type { Location } from './bridge.js';
	import Icon from './Icon.svelte';

	let { location }: { location: Location } = $props();

	const WIDTH = 300;
	const PX_PER_DEGREE = 2.4;
	const LABELS: Record<number, string> = {
		0: 'N',
		45: 'NE',
		90: 'E',
		135: 'SE',
		180: 'S',
		225: 'SW',
		270: 'W',
		315: 'NW'
	};
	// two turns of marks every 15 degrees, so the strip never shows an edge
	const MARKS = Array.from({ length: 49 }, (_, i) => i * 15 - 180);

	// unwrapped heading: follows the shortest turn from the previous one
	let unwrapped = 0;
	const continuous = $derived.by(() => {
		const delta = ((((location.heading - unwrapped) % 360) + 540) % 360) - 180;
		unwrapped += delta;
		return unwrapped;
	});
	const heading = Tween.of(() => continuous, { duration: () => motionDuration(180) });
	const offset = $derived(((heading.current % 360) + 360) % 360);
</script>

<section class="compass" aria-label="Location">
	<div class="window" style:width="{WIDTH}px">
		<div
			class="strip"
			style:transform="translateX({WIDTH / 2 - (offset + 180) * PX_PER_DEGREE}px)"
			aria-hidden="true"
		>
			{#each MARKS as degree (degree)}
				{@const label = LABELS[(degree + 360) % 360]}
				<span class="mark" class:cardinal={label} style:left="{(degree + 180) * PX_PER_DEGREE}px">
					{label ?? (degree + 360) % 360}
				</span>
			{/each}
		</div>
		<span class="needle" aria-hidden="true"></span>
	</div>
	<p class="street">
		<Icon name="pin" size={14} />
		<span>
			<strong>{location.street}</strong>{#if location.crossing}<span class="crossing"
					>{` · ${location.crossing}`}</span
				>{/if}
		</span>
	</p>
	<p class="zone">{location.zone}</p>
	<span class="sr-only">Heading {location.heading} degrees</span>
</section>

<style>
	.compass {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
	}

	.window {
		position: relative;
		height: 26px;
		overflow: hidden;
		mask-image: linear-gradient(90deg, transparent, #000 20%, #000 80%, transparent);
	}

	.strip {
		position: absolute;
		inset: 0;
		will-change: transform;
	}

	.mark {
		position: absolute;
		top: 4px;
		transform: translateX(-50%);
		font-size: 11px;
		opacity: 0.6;
		font-variant-numeric: tabular-nums;
	}

	.mark.cardinal {
		top: 2px;
		font-size: 15px;
		font-weight: 700;
		opacity: 1;
	}

	.needle {
		position: absolute;
		left: 50%;
		bottom: 0;
		width: 2px;
		height: 6px;
		transform: translateX(-50%);
		background: #fbbf24;
	}

	p {
		margin: 0;
	}

	.street {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 15px;
	}

	.crossing {
		opacity: 0.75;
	}

	.zone {
		font-size: 12px;
		opacity: 0.7;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
