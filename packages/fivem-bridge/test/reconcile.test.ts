// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flushSync } from 'svelte';
import { compileModule } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { createBridge, reconcile } from '../src/index.js';

describe('reconcile (plain values)', () => {
	it('mutates objects in place and returns the target', () => {
		const target: Record<string, unknown> = { a: 1, b: { c: 2, d: [1, 2, 3] }, gone: true };
		const inner = target.b;
		const result = reconcile(target, { a: 1, b: { c: 3, d: [1, 2] }, added: 'x' } as any);
		expect(result).toBe(target);
		expect(target).toEqual({ a: 1, b: { c: 3, d: [1, 2] }, added: 'x' });
		expect(target.b).toBe(inner);
	});

	it('matches array items by key and keeps their objects when they move', () => {
		const a = { slot: 1, count: 1 };
		const b = { slot: 2, count: 2 };
		const target = [a, b];
		reconcile(
			target,
			[
				{ slot: 2, count: 5 },
				{ slot: 1, count: 1 },
				{ slot: 3, count: 0 }
			],
			{ key: 'slot' }
		);
		expect(target).toEqual([
			{ slot: 2, count: 5 },
			{ slot: 1, count: 1 },
			{ slot: 3, count: 0 }
		]);
		expect(target[0]).toBe(b);
		expect(target[1]).toBe(a);
	});

	it('supports key functions, shrinking and index matching', () => {
		const target = [
			{ id: 'x', v: 1 },
			{ id: 'y', v: 2 },
			{ id: 'z', v: 3 }
		];
		const first = target[0];
		reconcile(target, [{ id: 'x', v: 9 }], { key: (item) => item.id });
		expect(target).toEqual([{ id: 'x', v: 9 }]);
		expect(target[0]).toBe(first);

		const by_index = [{ v: 1 }, { v: 2 }];
		const kept = by_index[1];
		reconcile(by_index, [{ v: 1 }, { v: 3 }, { v: 4 }]);
		expect(by_index).toEqual([{ v: 1 }, { v: 3 }, { v: 4 }]);
		expect(by_index[1]).toBe(kept);
	});

	it('returns the source when shapes are incompatible', () => {
		const source = [1];
		expect(reconcile({ a: 1 } as unknown, source as unknown)).toBe(source);
		expect(reconcile(1, 2)).toBe(2);
	});
});

describe('reconcile ($state proxies)', () => {
	it('only re-runs the effects that read a changed value', async () => {
		const source = `
			export function make() {
				const items = $state([{ slot: 0, count: 1 }, { slot: 1, count: 2 }, { slot: 2, count: 3 }]);
				const runs = { list: 0, 0: 0, 1: 0, 2: 0 };
				const stop = $effect.root(() => {
					$effect(() => { items.length; runs.list++; });
					for (const i of [0, 1, 2]) $effect(() => { items[i].count; runs[i]++; });
				});
				return { items, runs, stop };
			}`;
		const { js } = compileModule(source, { filename: 'probe.svelte.js', generate: 'client' });
		const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '.generated');
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, 'probe.svelte.js'), js.code);
		const probe = './.generated/probe.svelte.js';
		const { make } = await import(/* @vite-ignore */ probe);

		const { items, runs, stop } = make();
		flushSync();
		expect(runs).toEqual({ list: 1, 0: 1, 1: 1, 2: 1 });

		// Lua resends the whole inventory with one changed count.
		reconcile(
			items,
			[
				{ slot: 0, count: 1 },
				{ slot: 1, count: 20 },
				{ slot: 2, count: 3 }
			],
			{ key: 'slot' }
		);
		flushSync();
		expect(runs).toEqual({ list: 1, 0: 1, 1: 2, 2: 1 });
		expect(items[1].count).toBe(20);

		stop();
	});

	it('owned sync re-runs only the effects of changed values', async () => {
		const source = `
			export function make() {
				const items = $state([]);
				const runs = { list: 0, 0: 0, 1: 0, 2: 0 };
				let stop;
				return { items, runs, start() {
					stop = $effect.root(() => {
						$effect(() => { items.length; runs.list++; });
						for (const i of [0, 1, 2]) $effect(() => { items[i]?.count; runs[i]++; });
					});
				}, stop: () => stop() };
			}`;
		const { js } = compileModule(source, { filename: 'probe2.svelte.js', generate: 'client' });
		const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '.generated');
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, 'probe2.svelte.js'), js.code);
		const probe = './.generated/probe2.svelte.js';
		const { make } = await import(/* @vite-ignore */ probe);

		const target = new EventTarget();
		const bridge = createBridge({ target });
		const send = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }));
		const { items, runs, start, stop } = make();
		bridge.sync('inv', items, { key: 'slot', owned: true });
		send({ action: 'inv', data: [0, 1, 2].map((slot) => ({ slot, count: slot })) });
		start();
		flushSync();
		expect(runs).toEqual({ list: 1, 0: 1, 1: 1, 2: 1 });

		send({
			action: 'inv',
			data: [0, 1, 2].map((slot) => ({ slot, count: slot === 2 ? 30 : slot }))
		});
		flushSync();
		expect(runs).toEqual({ list: 1, 0: 1, 1: 1, 2: 2 });
		expect(items[2].count).toBe(30);
		stop();
		bridge.dispose();
	});
});

describe('bridge.sync', () => {
	it('reconciles each payload into the target', () => {
		const target = new EventTarget();
		const bridge = createBridge({ target });
		const send = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }));
		const items = [{ slot: 0, count: 0 }];
		const first = items[0];

		bridge.sync('inventory:set', items, { key: 'slot' });
		send({
			action: 'inventory:set',
			data: [
				{ slot: 0, count: 4 },
				{ slot: 1, count: 1 }
			]
		});
		expect(items).toEqual([
			{ slot: 0, count: 4 },
			{ slot: 1, count: 1 }
		]);
		expect(items[0]).toBe(first);
		bridge.dispose();
		send({ action: 'inventory:set', data: [] });
		expect(items).toHaveLength(2);
	});

	it('applies only the last payload of a frame with coalesce: frame', () => {
		const target = new EventTarget();
		const bridge = createBridge({ target });
		const send = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }));
		const state = { a: 0 };
		const writes: number[] = [];
		const proxy = new Proxy(state, {
			set(t, k, v) {
				writes.push(v);
				return Reflect.set(t, k, v);
			}
		});
		bridge.sync('s', proxy, { coalesce: 'frame' });
		send({ action: 's', data: { a: 1 } });
		send({ action: 's', data: { a: 2 } });
		send({ action: 's', data: { a: 3 } });
		expect(writes).toEqual([]);
		return new Promise<void>((resolve) =>
			setTimeout(() => {
				expect(writes).toEqual([3]);
				resolve();
			}, 80)
		);
	});

	it('reports a payload that cannot be reconciled', () => {
		const target = new EventTarget();
		const errors: unknown[] = [];
		const bridge = createBridge({ target, onError: (e) => errors.push(e) });
		bridge.sync('x', [] as unknown);
		target.dispatchEvent(new MessageEvent('message', { data: { action: 'x', data: 5 } }));
		expect(errors[0]).toBeInstanceOf(TypeError);
	});
});

describe('reconcile edge cases', () => {
	it('removes keys missing from the source, including on proxies', () => {
		const raw = { a: 1, b: 2, c: 3 };
		const target = new Proxy(raw, {});
		reconcile(target as Record<string, number>, { a: 1, c: 4 } as Record<string, number>);
		expect(raw).toEqual({ a: 1, c: 4 });
	});

	it('handles keyed insertions, removals and moves after an aligned prefix', () => {
		const items = [1, 2, 3, 4].map((id) => ({ id, v: id }));
		const [one, two, three, four] = items;
		reconcile(
			items,
			[
				{ id: 1, v: 1 },
				{ id: 4, v: 40 },
				{ id: 5, v: 5 },
				{ id: 2, v: 2 }
			],
			{ key: 'id' }
		);
		expect(items).toEqual([
			{ id: 1, v: 1 },
			{ id: 4, v: 40 },
			{ id: 5, v: 5 },
			{ id: 2, v: 2 }
		]);
		expect(items[0]).toBe(one);
		expect(items[1]).toBe(four);
		expect(items[3]).toBe(two);
		expect(items).not.toContain(three);
	});
});

describe('bridge.sync owned', () => {
	function owned_setup() {
		const target = new EventTarget();
		const bridge = createBridge({ target });
		const send = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }));
		const writes: string[] = [];
		const watch = <T extends object>(value: T, label: string): T =>
			new Proxy(value, {
				get(t, k, r) {
					const v = Reflect.get(t, k, r);
					return v !== null && typeof v === 'object' ? watch(v, `${label}.${String(k)}`) : v;
				},
				set(t, k, v) {
					writes.push(`${label}.${String(k)}=${JSON.stringify(v)}`);
					return Reflect.set(t, k, v);
				}
			});
		return { bridge, send, writes, watch };
	}

	const inventory = (counts: number[]) =>
		counts.map((count, slot) => ({ slot, name: `Item ${slot}`, count }));

	it('writes only the differences between consecutive payloads', () => {
		const { bridge, send, writes, watch } = owned_setup();
		const raw: Array<{ slot: number; name: string; count: number }> = [];
		const items = watch(raw, 'items');
		bridge.sync('inventory:set', items, { key: 'slot', owned: true });

		send({ action: 'inventory:set', data: inventory([1, 2, 3]) });
		writes.length = 0;
		send({ action: 'inventory:set', data: inventory([1, 5, 3]) });
		expect(writes).toEqual(['items.1.count=5']);
		expect(raw.map((i) => i.count)).toEqual([1, 5, 3]);
	});

	it('falls back to reconcile when keyed items move or the size changes', () => {
		const { bridge, send } = owned_setup();
		const items: Array<{ slot: number; count: number }> = [];
		bridge.sync('s', items, { key: 'slot', owned: true });
		send({
			action: 's',
			data: [
				{ slot: 1, count: 1 },
				{ slot: 2, count: 2 }
			]
		});
		const second = items[1];
		send({
			action: 's',
			data: [
				{ slot: 2, count: 2 },
				{ slot: 1, count: 1 },
				{ slot: 3, count: 3 }
			]
		});
		expect(items).toEqual([
			{ slot: 2, count: 2 },
			{ slot: 1, count: 1 },
			{ slot: 3, count: 3 }
		]);
		expect(items[0]).toBe(second);
		send({
			action: 's',
			data: [
				{ slot: 2, count: 9 },
				{ slot: 1, count: 1 },
				{ slot: 3, count: 3 }
			]
		});
		expect(items[0]).toEqual({ slot: 2, count: 9 });
	});

	it('keeps patches and later payloads consistent', () => {
		const { bridge, send } = owned_setup();
		const items: Array<{ slot: number; name: string; count: number }> = [];
		const handle = bridge.sync('inventory:set', items, { key: 'slot', owned: true });
		send({ action: 'inventory:set', data: inventory([1, 2]) });
		handle.patch([0, 'count'], 7);
		expect(items[0].count).toBe(7);
		// Lua resends the state where slot 0 went back to 1: the change must be written.
		send({ action: 'inventory:set', data: inventory([1, 2]) });
		expect(items[0].count).toBe(1);
		handle.patch([1], { slot: 1, name: 'Item 1', count: 4 });
		send({ action: 'inventory:set', data: inventory([1, 4]) });
		expect(items[1]).toEqual({ slot: 1, name: 'Item 1', count: 4 });
		expect(() => handle.patch([5, 'count'], 1)).toThrow(TypeError);
	});

	it('batches payloads and patches per frame, in order', async () => {
		const { bridge, send } = owned_setup();
		const items: Array<{ slot: number; name: string; count: number }> = [];
		const handle = bridge.sync('inventory:set', items, {
			key: 'slot',
			owned: true,
			coalesce: 'frame'
		});
		send({ action: 'inventory:set', data: inventory([1, 2]) });
		handle.patch([1, 'count'], 9);
		expect(items).toEqual([]);
		handle.flush();
		expect(items.map((i) => i.count)).toEqual([1, 9]);

		// A patch made before a payload of the same frame is superseded by that payload;
		// patches made after it are applied on top, in call order.
		handle.patch([0, 'count'], 50);
		send({ action: 'inventory:set', data: inventory([3, 4]) });
		handle.patch([1, 'count'], 5);
		handle.patch([1, 'count'], 6);
		expect(items.map((i) => i.count)).toEqual([1, 9]);
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(items.map((i) => i.count)).toEqual([3, 6]);

		// The record of the state follows the patches: resending it changes nothing.
		send({ action: 'inventory:set', data: inventory([3, 6]) });
		handle.flush();
		expect(items.map((i) => i.count)).toEqual([3, 6]);
	});

	it('defers patches to the frame with coalesce: frame', async () => {
		const { bridge, send } = owned_setup();
		const items: Array<{ slot: number; name: string; count: number }> = [];
		const handle = bridge.sync('inventory:set', items, {
			key: 'slot',
			owned: true,
			coalesce: 'frame'
		});
		send({ action: 'inventory:set', data: inventory([1, 2, 3]) });
		handle.flush();
		const writes: number[] = [];
		const row = items[2];
		items[2] = new Proxy(row, {
			set(t, k, v) {
				writes.push(v);
				return Reflect.set(t, k, v);
			}
		});
		for (let n = 10; n < 14; n++) handle.patch([2, 'count'], n);
		expect(writes).toEqual([]);
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(writes).toEqual([10, 11, 12, 13]);
		expect(items[2].count).toBe(13);
	});

	it('reports an invalid deferred patch instead of throwing', () => {
		const errors: unknown[] = [];
		const target = new EventTarget();
		const bridge = createBridge({ target, onError: (error) => errors.push(error) });
		const items: unknown[] = [];
		const handle = bridge.sync('s', items, { coalesce: 'frame' });
		expect(() => handle.patch([5, 'count'], 1)).not.toThrow();
		handle.flush();
		expect(errors).toHaveLength(1);
		expect(errors[0]).toBeInstanceOf(TypeError);
	});

	it('resync() forgets the previous payload', () => {
		const { bridge, send } = owned_setup();
		const state: Record<string, number> = {};
		const handle = bridge.sync('s', state, { owned: true });
		send({ action: 's', data: { a: 1 } });
		state.a = 50; // direct write: not seen by the diff...
		send({ action: 's', data: { a: 1 } });
		expect(state.a).toBe(50);
		handle.resync(); // ...until a resync
		send({ action: 's', data: { a: 1 } });
		expect(state.a).toBe(1);
	});
});
