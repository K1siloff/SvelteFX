// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureGlass, glass, glassAttributes, glassEngine, startGlass } from '../src/index.js';
import GlassHost from './fixtures/GlassHost.svelte';

// jsdom has no WebGL: getContext answers null, as a browser without WebGL does
beforeEach(() => {
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
	vi.restoreAllMocks();
	document.documentElement.className = '';
});

const canvases = () => document.querySelectorAll('canvas[data-liquid-glass]').length;

describe('glass', () => {
	it('turns settings into data-glass attributes', () => {
		expect(glassAttributes({ mode: 'liquid', blur: 12 })).toMatchObject({
			'data-glass': 'liquid',
			'data-glass-blur': '12',
			'data-glass-refraction': undefined
		});
		expect(glassAttributes({})['data-glass']).toBe('blur');
	});

	it('starts one shared engine with the first glass element and stops it with the last', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const a = document.createElement('div');
		const b = document.createElement('div');
		const first = glass(a, { mode: 'liquid', blur: 6 })!;
		const second = glass(b)!;
		expect(canvases()).toBe(1);
		expect(a.getAttribute('data-glass')).toBe('liquid');
		expect(a.getAttribute('data-glass-blur')).toBe('6');
		expect(b.getAttribute('data-glass')).toBe('blur');

		first.update?.({ mode: 'lens' });
		expect(a.getAttribute('data-glass')).toBe('lens');
		expect(a.hasAttribute('data-glass-blur')).toBe(false);

		// without WebGL the page keeps its own CSS: `lg-fallback` on <html>
		expect(glassEngine()?.supported).toBe(false);
		expect(document.documentElement.classList.contains('lg-fallback')).toBe(true);

		first.destroy?.();
		expect(canvases()).toBe(1);
		expect(a.hasAttribute('data-glass')).toBe(false);
		second.destroy?.();
		second.destroy?.(); // twice is harmless
		expect(canvases()).toBe(0);
		expect(glassEngine()).toBeNull();
		expect(document.documentElement.classList.contains('lg-fallback')).toBe(false);
	});

	it('turns the CSS backdrop-filter off over the game, where FiveM draws it black', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const html = document.documentElement;
		const sheets = () => document.head.querySelectorAll('style[data-liquid-glass]').length;
		const stop = startGlass({ source: 'game', autoBackdrop: true });
		expect(html.classList.contains('lg-backdrop')).toBe(true);
		expect(sheets()).toBe(1);
		// not over the game: the page's own backdrop-filter is kept
		configureGlass({ autoBackdrop: false });
		expect(html.classList.contains('lg-backdrop')).toBe(false);
		stop();
		expect(sheets()).toBe(0);
		configureGlass({ source: null });
	});

	it('keeps engine options for the next start, and startGlass holds the engine', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		configureGlass({ temporal: 0.8, modes: { blur: { blur: 20 } } });
		const stop = startGlass({ ior: 1.4 });
		expect(glassEngine()?.options.temporal).toBe(0.8);
		expect(glassEngine()?.options.ior).toBe(1.4);
		expect(glassEngine()?.options.modes.blur.blur).toBe(20);
		expect(glassEngine()?.options.modes.liquid.refraction).toBe(70); // merged, not replaced
		stop();
		expect(glassEngine()).toBeNull();
		configureGlass({ temporal: 0.5, ior: 1.5, modes: { blur: { blur: 14 } } });
	});

	it('<Glass> renders its tag with the attributes and releases the engine on destroy', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const target = document.createElement('div');
		document.body.appendChild(target);
		const app = mount(GlassHost, { target });
		flushSync();
		const section = target.querySelector('section')!;
		expect(section.getAttribute('data-glass')).toBe('liquid');
		expect(section.getAttribute('data-glass-light')).toBe('0.5');
		expect(section.className).toBe('card');
		expect(section.textContent).toBe('Bank');
		expect(canvases()).toBe(1);
		unmount(app);
		expect(canvases()).toBe(0);
		target.remove();
	});
});
