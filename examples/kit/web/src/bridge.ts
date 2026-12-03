import { createBridge, type BridgeContract } from '@sveltefx/fivem-bridge';

export interface Slot {
	slot: number;
	name: string;
	count: number;
}

export interface ShopItem {
	id: string;
	label: string;
	price: number;
}

/** Everything client.lua and this page exchange. */
export interface Contract extends BridgeContract {
	events: {
		'inventory:set': Slot[];
		'inventory:slot': { slot: number; count: number };
		money: number;
		notify: { message: string; type?: 'info' | 'success' | 'warning' | 'error' };
	};
	callbacks: {
		'shop:list': { request: undefined; response: ShopItem[] };
		'shop:buy': { request: { id: string; quantity: number }; response: { money: number } };
		'player:info': { request: undefined; response: { name: string; health: number; lua: string } };
	};
}

export const bridge = createBridge<Contract>({ inspect: import.meta.env.DEV });

/**
 * Outside FiveM (vite dev server), answers like client.lua so the page can be developed in a
 * browser. Call it after mounting: messages emitted before a component listens are not replayed.
 */
export function startBrowserMocks() {
	if (bridge.inNui) return;
	const names = [
		'Bread',
		'Water',
		'Bandage',
		'Lockpick',
		'Phone',
		'Radio',
		'Repair kit',
		'Fuel can'
	];
	const inventory: Slot[] = Array.from({ length: 2000 }, (_, i) => ({
		slot: i,
		name: names[i % names.length],
		count: ((i + 1) * 7) % 13
	}));
	const shop: ShopItem[] = [
		{ id: 'bread', label: 'Bread', price: 5 },
		{ id: 'water', label: 'Water', price: 3 },
		{ id: 'bandage', label: 'Bandage', price: 40 },
		{ id: 'lockpick', label: 'Lockpick', price: 250 }
	];
	let money = 500;

	bridge.mock.callback('shop:list', () => shop);
	bridge.mock.callback('player:info', async () => {
		await new Promise((resolve) => setTimeout(resolve, 300));
		return { name: 'Browser', health: 100, lua: 'mock (no Lua outside FiveM)' };
	});
	bridge.mock.callback('shop:buy', ({ id, quantity }) => {
		const item = shop.find((i) => i.id === id);
		if (!item) throw new Error('unknown item');
		const total = item.price * quantity;
		if (total > money) throw new Error(`not enough money (${total}$ needed)`);
		money -= total;
		inventory[0].count += quantity;
		bridge.mock.emit('inventory:slot', { slot: 0, count: inventory[0].count });
		bridge.mock.emit('money', money);
		bridge.mock.emit('notify', {
			message: `Bought ${quantity}x ${item.label} for ${total}$`,
			type: 'success'
		});
		return { money };
	});

	bridge.mock.emit('sfx:visible', true);
	bridge.mock.emit('inventory:set', structuredClone(inventory));
	bridge.mock.emit('money', money);
}
