import { defineConfig } from 'vite';

// JSX through esbuild's automatic runtime: no React plugin needed for a production build.
export default defineConfig({
	base: './',
	esbuild: { jsx: 'automatic' },
	build: { target: 'es2022' }
});
