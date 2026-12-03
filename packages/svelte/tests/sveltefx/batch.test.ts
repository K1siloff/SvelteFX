// SvelteFX runtime change: batches share empty collections until they write to them
// (packages/svelte/src/internal/client/reactivity/batch.js, docs/decisions/0005).
// In development the shared ones throw when written, so any path that writes without taking
// its own copy fails here and in the upstream suites.
import { assert, describe, it } from 'vitest';
import { flushSync, fork } from '../../src/index-client';
import * as $ from '../../src/internal/client/runtime';
import {
	block,
	branch,
	effect_root,
	render_effect,
	user_effect
} from '../../src/internal/client/reactivity/effects';
import { set, state } from '../../src/internal/client/reactivity/sources';
import { disable_async_mode_flag, enable_async_mode_flag } from '../../src/internal/flags';

describe('batches with shared empty collections', () => {
	it('runs one batch per synchronous write, as FiveM messages arrive', () => {
		const count = state(0);
		const seen: number[] = [];
		const destroy = effect_root(() => {
			render_effect(() => {
				seen.push($.get(count));
			});
		});
		for (let i = 1; i <= 200; i++) flushSync(() => set(count, i));
		assert.equal(seen.length, 201);
		assert.equal(seen.at(-1), 200);
		destroy();
	});

	it('keeps branches and commit callbacks of one batch out of the next ones', () => {
		const show = state(true);
		const value = state(0);
		const log: string[] = [];
		const destroy = effect_root(() => {
			block(() => {
				if ($.get(show)) {
					branch(() => {
						render_effect(() => {
							log.push(`shown:${$.get(value)}`);
						});
					});
				}
			});
			user_effect(() => {
				log.push(`effect:${$.get(show)}:${$.get(value)}`);
			});
		});
		flushSync();
		flushSync(() => set(value, 1));
		flushSync(() => set(show, false));
		flushSync(() => set(value, 2));
		flushSync(() => set(show, true));
		// the same log as with upstream's batch.js, which allocates every collection per batch
		assert.deepEqual(log, [
			'shown:0',
			'effect:true:0',
			'shown:1',
			'effect:true:1',
			'effect:false:1',
			'shown:2',
			'effect:false:2',
			'shown:2',
			'effect:true:2'
		]);
		destroy();
	});

	it('commits and discards forks independently', () => {
		enable_async_mode_flag();
		try {
			const value = state(0);
			const log: number[] = [];
			const destroy = effect_root(() => {
				block(() => {
					branch(() => {
						render_effect(() => {
							log.push($.get(value));
						});
					});
				});
			});
			flushSync();

			const discarded = fork(() => set(value, 1));
			discarded.discard();
			flushSync();
			assert.equal($.get(value), 0);

			const committed = fork(() => set(value, 2));
			void committed.commit();
			flushSync();
			assert.equal($.get(value), 2);
			assert.equal(log.at(-1), 2);
			assert.notInclude(log, 1);

			// a later ordinary write is unaffected by the forks' state
			flushSync(() => set(value, 3));
			assert.equal(log.at(-1), 3);
			destroy();
		} finally {
			disable_async_mode_flag();
		}
	});
});
