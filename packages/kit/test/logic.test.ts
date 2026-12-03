import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBridge, type StandardSchemaV1 } from '@sveltefx/fivem-bridge';
import {
	createForm,
	createNotifications,
	createVirtualizer,
	scrollTopFor,
	virtualRange
} from '../src/index.js';

describe('virtualRange', () => {
	it('renders the visible rows plus overscan', () => {
		const range = virtualRange({
			count: 1000,
			itemHeight: 20,
			viewport: 100,
			scrollTop: 400,
			overscan: 2
		});
		// rows 20..25 visible, 2 more on each side
		expect(range).toEqual({
			start: 18,
			end: 27,
			paddingTop: 360,
			paddingBottom: 19460,
			totalHeight: 20000
		});
		expect(range.paddingTop + (range.end - range.start) * 20 + range.paddingBottom).toBe(
			range.totalHeight
		);
	});

	it('handles grids, gaps, the ends of the list and empty lists', () => {
		const grid = virtualRange({
			count: 50,
			itemHeight: 64,
			gap: 8,
			columns: 5,
			viewport: 144,
			scrollTop: 0,
			overscan: 0
		});
		// 10 rows of 72 px (last without gap): rows 0 and 1 visible
		expect(grid).toMatchObject({ start: 0, end: 10, paddingTop: 0, totalHeight: 712 });
		const bottom = virtualRange({
			count: 50,
			itemHeight: 64,
			gap: 8,
			columns: 5,
			viewport: 144,
			scrollTop: 10_000,
			overscan: 1
		});
		expect(bottom.end).toBe(50);
		expect(bottom.paddingBottom).toBe(0);
		expect(virtualRange({ count: 0, itemHeight: 10, viewport: 100, scrollTop: 0 })).toEqual({
			start: 0,
			end: 0,
			paddingTop: 0,
			paddingBottom: 0,
			totalHeight: 0
		});
	});

	it('scrollTopFor() scrolls only as far as needed', () => {
		const base = { itemHeight: 20, viewport: 100 };
		expect(scrollTopFor(50, { ...base, scrollTop: 0 }, 'start')).toBe(1000);
		expect(scrollTopFor(2, { ...base, scrollTop: 0 })).toBe(0);
		expect(scrollTopFor(10, { ...base, scrollTop: 0 })).toBe(120);
		expect(scrollTopFor(1, { ...base, scrollTop: 200 })).toBe(20);
	});
});

describe('createNotifications', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('expires, replaces by id and keeps at most max', () => {
		const notifications = createNotifications({ max: 2, duration: 1000 });
		notifications.push('a');
		notifications.push({ message: 'b', duration: 0 });
		notifications.push({ message: 'c', type: 'error', id: 'fuel' });
		expect(notifications.current.map((n) => n.message)).toEqual(['b', 'c']);
		notifications.push({ message: 'c2', id: 'fuel' });
		expect(notifications.current.map((n) => n.message)).toEqual(['b', 'c2']);
		vi.advanceTimersByTime(1001);
		expect(notifications.current.map((n) => n.message)).toEqual(['b']);
	});

	it('pauses and resumes the timer', () => {
		const notifications = createNotifications({ duration: 1000 });
		const id = notifications.push('hold');
		vi.advanceTimersByTime(600);
		notifications.pause(id);
		vi.advanceTimersByTime(5000);
		expect(notifications.current).toHaveLength(1);
		notifications.resume(id);
		vi.advanceTimersByTime(399);
		expect(notifications.current).toHaveLength(1);
		vi.advanceTimersByTime(2);
		expect(notifications.current).toHaveLength(0);
	});

	it('shows what Lua sends', () => {
		const target = new EventTarget();
		const bridge = createBridge({ target });
		const notifications = createNotifications();
		notifications.listen(bridge, 'notify');
		target.dispatchEvent(
			new MessageEvent('message', {
				data: { action: 'notify', data: { message: 'Paid', type: 'success' } }
			})
		);
		target.dispatchEvent(
			new MessageEvent('message', { data: { action: 'notify', data: 'Plain text' } })
		);
		target.dispatchEvent(
			new MessageEvent('message', { data: { action: 'notify', data: { nope: 1 } } })
		);
		expect(notifications.current.map((n) => [n.message, n.type])).toEqual([
			['Paid', 'success'],
			['Plain text', 'info']
		]);
		bridge.dispose();
		notifications.dispose();
	});
});

describe('createForm', () => {
	it('accepts validator functions that return undefined or empty lists for valid fields', async () => {
		const form = createForm({
			initial: { quantity: 1 },
			validate: ({ quantity }) => ({
				quantity: quantity > 0 ? undefined : ['Too low'],
				'': []
			})
		});
		expect(await form.validate()).toBe(true);
		expect(form.current.errors).toEqual({});
		form.set('quantity', 0);
		expect(await form.validate()).toBe(false);
		expect(form.current.errors).toEqual({ quantity: ['Too low'] });
	});

	const schema: StandardSchemaV1<unknown, { name: string; amount: number }> = {
		'~standard': {
			version: 1,
			vendor: 'test',
			validate(value) {
				const v = value as { name: string; amount: number };
				const issues = [];
				if (v.name.trim() === '') issues.push({ message: 'Required', path: ['name'] });
				if (!(v.amount > 0))
					issues.push({ message: 'Must be positive', path: [{ key: 'amount' }] });
				return issues.length ? { issues } : { value: { name: v.name.trim(), amount: v.amount } };
			}
		}
	};

	it('validates with a Standard Schema and shows errors of touched fields only', async () => {
		const form = createForm({ initial: { name: '', amount: 0 }, validate: schema });
		expect(await form.validate()).toBe(false);
		expect(form.errorsFor('name')).toEqual([]);
		expect(form.current.shown).toEqual({});
		form.touch('name');
		expect(form.errorsFor('name')).toEqual(['Required']);
		expect(form.current.shown).toEqual({ name: ['Required'] });
		form.set('name', 'Ada');
		await form.validate();
		expect(form.current.errors).toEqual({ amount: ['Must be positive'] });
		expect(form.current.dirty).toBe(true);
	});

	it('submits the schema output, reveals all errors on a failed submit and reports onSubmit errors', async () => {
		const submitted: unknown[] = [];
		let fail = false;
		const form = createForm({
			initial: { name: '', amount: 0 },
			validate: schema,
			onSubmit: (values) => {
				if (fail) throw new Error('Lua said no');
				submitted.push(values);
			}
		});
		const event = new Event('submit', { cancelable: true });
		expect(await form.submit(event)).toBe(false);
		expect(event.defaultPrevented).toBe(true);
		expect(form.errorsFor('amount')).toEqual(['Must be positive']);

		form.setValues({ name: '  Ada ', amount: 5 });
		expect(await form.submit()).toBe(true);
		expect(submitted).toEqual([{ name: 'Ada', amount: 5 }]);

		fail = true;
		expect(await form.submit()).toBe(false);
		expect((form.current.submitError as Error).message).toBe('Lua said no');
		expect(form.current.submitting).toBe(false);
	});

	it('sets nested paths immutably and resets', () => {
		const initial = { address: { city: 'LS' }, items: [{ count: 1 }] };
		const form = createForm({ initial });
		form.set(['items', 0, 'count'], 3);
		form.set('address.city', 'Paleto');
		expect(form.current.values).toEqual({ address: { city: 'Paleto' }, items: [{ count: 3 }] });
		expect(initial.items[0].count).toBe(1);
		expect(Array.isArray(form.current.values.items)).toBe(true);
		form.reset();
		expect(form.current.values).toBe(initial);
		expect(form.current.dirty).toBe(false);
	});
});

describe('createVirtualizer', () => {
	it('lays out estimated rows, then measured ones, in O(log n)', () => {
		const v = createVirtualizer({ count: 1000, estimateSize: 20, gap: 2 });
		expect(v.total()).toBe(1000 * 22 - 2);
		expect(v.offsetOf(10)).toBe(220);
		expect(v.indexAt(221)).toBe(10);
		expect(v.range(220, 100, 0)).toEqual({ start: 10, end: 15 });

		// item 5 measures 120 px instead of 20: everything after it moves down by 100
		expect(v.measure(5, 120)).toBe(100);
		expect(v.measure(5, 120)).toBe(0);
		expect(v.measured(5)).toBe(true);
		expect(v.measured(6)).toBe(false);
		expect(v.offsetOf(5)).toBe(110);
		expect(v.offsetOf(6)).toBe(232);
		expect(v.offsetOf(10)).toBe(320);
		expect(v.indexAt(200)).toBe(5);
		expect(v.indexAt(232)).toBe(6);
		expect(v.total()).toBe(1000 * 22 - 2 + 100);
	});

	it('sizes a grid row by its tallest item', () => {
		const v = createVirtualizer({ count: 10, estimateSize: 50, columns: 3 });
		expect(v.rows).toBe(4);
		v.measure(4, 80);
		v.measure(3, 60);
		expect(v.sizeOf(5)).toBe(80);
		expect(v.offsetOf(6)).toBe(130);
		v.measure(4, 40);
		expect(v.sizeOf(5)).toBe(60);
		expect(v.indexAt(115)).toBe(6);
		expect(v.range(0, 60, 0)).toEqual({ start: 0, end: 6 });
	});

	it('keeps known sizes on reset and aligns scroll targets', () => {
		const v = createVirtualizer({ count: 100, estimateSize: 10 });
		v.reset({ count: 100, estimateSize: 10 }, (i) => (i === 0 ? 50 : undefined));
		expect(v.offsetOf(1)).toBe(50);
		expect(v.offsetFor(20, 100, 0, 'start')).toBe(240);
		expect(v.offsetFor(20, 100, 0, 'end')).toBe(150);
		expect(v.offsetFor(20, 100, 0, 'center')).toBe(195);
		expect(v.offsetFor(20, 100, 0, 'nearest')).toBe(150);
		expect(v.offsetFor(20, 100, 200, 'nearest')).toBe(200);
		expect(v.offsetFor(99, 100, 0, 'start')).toBe(v.total() - 100);
	});

	it('matches a plain sum on random sizes', () => {
		let seed = 7;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		const v = createVirtualizer({ count: 777, estimateSize: 30, gap: 1 });
		const sizes = Array.from({ length: 777 }, () => 30);
		for (let n = 0; n < 2000; n++) {
			const i = Math.floor(random() * 777);
			sizes[i] = Math.round(random() * 200);
			v.measure(i, sizes[i]);
		}
		let offset = 0;
		for (let i = 0; i < 777; i++) {
			expect(v.offsetOf(i)).toBe(offset);
			expect(v.indexAt(offset + sizes[i] / 2)).toBe(sizes[i] === 0 ? v.indexAt(offset) : i);
			offset += sizes[i] + 1;
		}
		expect(v.total()).toBe(offset - 1);
	});
});
