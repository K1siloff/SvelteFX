import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// The source is apps/svelte/src: `dedupe` makes its `svelte` imports resolve here, to SvelteFX.
export default defineConfig({
	base: './',
	plugins: [svelte()],
	resolve: { dedupe: ['svelte'] },
	build: { target: 'es2022' }
});
