import { svelte } from '@sveltejs/vite-plugin-svelte';
import { sveltefx } from '@sveltefx/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [svelte(), sveltefx({ outDir: '../dist' })]
});
