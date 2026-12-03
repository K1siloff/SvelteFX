// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { NuiCallbackError, type BridgeContract, type StandardSchemaV1 } from '../src/index.js';
import { createTestBridge } from '../src/testing.js';

interface Contract extends BridgeContract {
	events: { 'hud:health': number; 'bank:open': { owner: string } };
	callbacks: {
		'bank:deposit': { request: { amount: number }; response: { balance: number } };
		'bank:close': { request: undefined; response: null };
	};
}

describe('createTestBridge', () => {
	it('answers calls through the real HTTP path and records them', async () => {
		const lua = createTestBridge<Contract>();
		lua.respond('bank:deposit', ({ amount }) => ({ balance: 100 + amount }));
		await expect(lua.bridge.call('bank:deposit', { amount: 50 })).resolves.toEqual({
			balance: 150
		});
		expect(lua.callsTo('bank:deposit')).toEqual([{ amount: 50 }]);

		lua.respond('bank:deposit', () => {
			throw new Error('not enough money');
		});
		await expect(lua.bridge.call('bank:deposit', { amount: 1 })).rejects.toThrow(
			'not enough money'
		);
		await expect(lua.bridge.call('bank:close')).rejects.toBeInstanceOf(NuiCallbackError);
		expect(lua.calls.map((c) => c.name)).toEqual(['bank:deposit', 'bank:deposit', 'bank:close']);
		lua.dispose();
	});

	it('delivers messages, batches and plain messages, and flushes frame updates', () => {
		const lua = createTestBridge<Contract>();
		const health = lua.bridge.store('hud:health', 100);
		const owners: string[] = [];
		lua.bridge.on('bank:open', ({ owner }) => owners.push(owner));
		lua.emit('hud:health', 80);
		lua.emitBatch([
			['hud:health', 60],
			['bank:open', { owner: 'Franklin' }]
		]);
		lua.emitRaw({ action: 'bank:open', data: { owner: 'Lamar' } });
		expect(health.current).toBe(100);
		lua.flush();
		expect(health.current).toBe(60);
		expect(owners).toEqual(['Franklin', 'Lamar']);
		lua.dispose();
	});

	it('runs validators and collects the errors', () => {
		const number: StandardSchemaV1<unknown, number> = {
			'~standard': {
				version: 1,
				vendor: 'test',
				validate: (value) =>
					typeof value === 'number' ? { value } : { issues: [{ message: 'not a number' }] }
			}
		};
		const lua = createTestBridge<Contract>({ validators: { events: { 'hud:health': number } } });
		const seen: number[] = [];
		lua.bridge.on('hud:health', (value) => seen.push(value));
		lua.emit('hud:health', 'oops' as never);
		lua.emit('hud:health', 5);
		expect(seen).toEqual([5]);
		expect(lua.errors).toHaveLength(1);
		expect(lua.errors[0].context).toEqual({ kind: 'validation', name: 'hud:health' });
		lua.dispose();
	});
});
