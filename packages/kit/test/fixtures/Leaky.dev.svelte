<script lang="ts">
	import type { Bridge } from '@sveltefx/fivem-bridge';
	import { onMount } from 'svelte';
	import { later } from './library.js';

	let { bridge, clean = false }: { bridge: Bridge<any>; clean?: boolean } = $props();

	onMount(() => {
		const key = () => {};
		window.addEventListener('keydown', key);
		const interval = setInterval(() => {}, 10);
		let frame = requestAnimationFrame(function loop() {
			frame = requestAnimationFrame(loop);
		});
		const timeout = setTimeout(() => {}, 20);
		const off = bridge.on('hud:speed', () => {});
		// a library's own timer: not the component's to cancel
		later(() => {}, 20);
		if (!clean) return;
		return () => {
			window.removeEventListener('keydown', key);
			clearInterval(interval);
			cancelAnimationFrame(frame);
			clearTimeout(timeout);
			off();
		};
	});
</script>

<p>leaky</p>
