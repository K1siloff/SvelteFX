<!-- Lucide icons (ISC license), inlined: no font or network request inside FiveM. -->
<script lang="ts">
	type Shape = string | { cx: number; cy: number; r: number };
	const shapes = {
		package: [
			'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z',
			'M12 22V12',
			'm3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7',
			'm7.5 4.27 9 5.15'
		],
		cart: [
			{ cx: 8, cy: 21, r: 1 },
			{ cx: 19, cy: 21, r: 1 },
			'M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12'
		],
		sliders: [
			'M21 4h-7',
			'M10 4H3',
			'M21 12h-9',
			'M8 12H3',
			'M21 20h-5',
			'M12 20H3',
			'M14 2v4',
			'M8 10v4',
			'M16 18v4'
		],
		undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11'],
		redo: ['m15 14 5-5-5-5', 'M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13'],
		wallet: [
			'M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1',
			'M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4'
		],
		user: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', { cx: 12, cy: 7, r: 4 }],
		refresh: [
			'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
			'M21 3v5h-5',
			'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
			'M8 16H3v5'
		],
		x: ['M18 6 6 18', 'm6 6 12 12']
	} satisfies Record<string, Shape[]>;

	let { name, size = 18 }: { name: keyof typeof shapes; size?: number } = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	{#each shapes[name] as shape, i (i)}
		{#if typeof shape === 'string'}<path d={shape} />{:else}<circle
				cx={shape.cx}
				cy={shape.cy}
				r={shape.r}
			/>{/if}
	{/each}
</svg>
