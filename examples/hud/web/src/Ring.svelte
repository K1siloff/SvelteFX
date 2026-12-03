<!-- One status value (0 to 100) as a ring around its icon. -->
<script lang="ts">
	import Icon, { type IconName } from './Icon.svelte';

	interface Props {
		value: number;
		icon: IconName;
		label: string;
		color: string;
		/** Below this value the ring blinks. */
		low?: number;
	}

	let { value, icon, label, color, low = 20 }: Props = $props();

	const R = 21;
	const LENGTH = 2 * Math.PI * R;
	const clamped = $derived(Math.min(100, Math.max(0, value)));
</script>

<div
	class="ring"
	class:low={clamped <= low}
	style:--color={color}
	role="meter"
	aria-label={label}
	aria-valuemin={0}
	aria-valuemax={100}
	aria-valuenow={Math.round(clamped)}
>
	<svg viewBox="0 0 48 48" aria-hidden="true">
		<circle class="track" cx="24" cy="24" r={R} />
		<circle
			class="value"
			cx="24"
			cy="24"
			r={R}
			stroke-dasharray={LENGTH}
			stroke-dashoffset={LENGTH * (1 - clamped / 100)}
		/>
	</svg>
	<span class="icon"><Icon name={icon} size={18} /></span>
</div>

<style>
	.ring {
		position: relative;
		width: 48px;
		height: 48px;
		color: var(--color);
	}

	svg {
		position: absolute;
		inset: 0;
		transform: rotate(-90deg);
	}

	circle {
		fill: rgb(0 0 0 / 0.45);
		stroke-width: 4;
	}

	.track {
		stroke: rgb(255 255 255 / 0.12);
	}

	.value {
		fill: none;
		stroke: currentColor;
		stroke-linecap: round;
		transition: stroke-dashoffset var(--hud-ease, 200ms) ease-out;
	}

	.icon {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
	}

	.low .icon {
		animation: blink 1s steps(2, jump-none) infinite;
	}

	:global([data-motion='none']) .low .icon {
		animation: none;
	}

	@keyframes blink {
		50% {
			opacity: 0.25;
		}
	}
</style>
