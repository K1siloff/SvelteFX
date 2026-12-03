// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	currentMotion,
	fadeFx,
	flipFx,
	motion,
	motionDuration,
	motionPreference,
	popFx,
	slideFx
} from '../src/index.js';

function media(reduce: boolean) {
	vi.stubGlobal('matchMedia', (query: string) => ({
		matches: reduce && query === '(prefers-reduced-motion: reduce)',
		media: query
	}));
}

afterEach(() => {
	motionPreference.set('system');
	vi.unstubAllGlobals();
});

const element = () => document.body.appendChild(document.createElement('div'));

describe('motion preference', () => {
	it('follows the system unless the player chose', () => {
		media(false);
		expect(currentMotion()).toBe('full');
		media(true);
		expect(currentMotion()).toBe('reduced');
		motionPreference.set('full');
		expect(currentMotion()).toBe('full');
		motionPreference.set('none');
		expect(currentMotion()).toBe('none');
		expect(motionDuration(150)).toBe(0);
		motionPreference.set('reduced');
		expect(motionDuration(150)).toBe(150);
	});

	it('is a store that follows the preference', () => {
		media(true);
		const seen: string[] = [];
		const stop = motion.subscribe((value) => seen.push(value));
		motionPreference.set('none');
		motionPreference.set('full');
		motionPreference.set('full');
		stop();
		expect(seen).toEqual(['reduced', 'none', 'full']);
		expect(motion.current).toBe('full');
	});

	it('is full without matchMedia', () => {
		vi.stubGlobal('matchMedia', undefined);
		expect(currentMotion()).toBe('full');
	});
});

describe('transitions', () => {
	it('slide from an edge with opacity and transform only', () => {
		motionPreference.set('full');
		const config = slideFx(element(), { from: 'left', distance: 20 });
		expect(config.duration).toBe(180);
		expect(config.css!(0, 1)).toBe('opacity: 0; transform: translateX(-20px)');
		expect(config.css!(1, 0)).toBe('opacity: 1; transform: translateX(0px)');
		expect(slideFx(element(), { from: 'bottom' }).css!(0, 1)).toContain('translateY(16px)');
		expect(slideFx(element(), { from: 'top' }).css!(0, 1)).toContain('translateY(-16px)');
	});

	it('pop scales and keeps an existing transform', () => {
		motionPreference.set('full');
		const node = element();
		node.style.transform = 'rotate(5deg)';
		const config = popFx(node, { scale: 0.5, duration: 90 });
		expect(config.duration).toBe(90);
		expect(config.css!(0, 1)).toBe('opacity: 0; transform: rotate(5deg) scale(0.5)');
	});

	it('only fade with reduced motion, and do nothing with animations off', () => {
		motionPreference.set('reduced');
		expect(slideFx(element()).css!(0.5, 0.5)).toBe('opacity: 0.5');
		expect(popFx(element()).css!(0.5, 0.5)).toBe('opacity: 0.5');
		expect(fadeFx(element()).css!(0.25, 0.75)).toBe('opacity: 0.25');
		motionPreference.set('none');
		expect(slideFx(element()).duration).toBe(0);
		expect(fadeFx(element()).duration).toBe(0);
	});

	it('make a leaving element ignore clicks and focus', () => {
		const node = element();
		fadeFx(node, {}, { direction: 'in' });
		expect(node.hasAttribute('inert')).toBe(false);
		fadeFx(node, {}, { direction: 'out' });
		expect(node.hasAttribute('inert')).toBe(true);
		expect(node.style.pointerEvents).toBe('none');
	});

	it('flip moves items only with full motion', () => {
		const from = new DOMRect(0, 0, 10, 10);
		const to = new DOMRect(0, 40, 10, 10);
		motionPreference.set('reduced');
		expect(flipFx(element(), { from, to }).duration).toBe(0);
		motionPreference.set('full');
		// svelte/animate's flip does the measuring (jsdom has no layout to check it against)
		const config = flipFx(element(), { from, to }, { duration: 300 });
		expect(config.duration).toBe(300);
		expect(typeof config.css).toBe('function');
	});
});
