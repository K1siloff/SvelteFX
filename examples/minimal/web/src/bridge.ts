import { createBridge, type BridgeContract } from '@sveltefx/fivem-bridge';

export interface Hud {
	health: number;
	armour: number;
	speed: number;
}

/** Everything client.lua and this page exchange. */
export interface Contract extends BridgeContract {
	events: {
		'hud:update': Partial<Hud>;
	};
	callbacks: {
		'demo:greet': { request: { name: string }; response: { message: string } };
	};
}

const is_number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

export const bridge = createBridge<Contract>({
	inspect: import.meta.env.DEV,
	validators: {
		events: {
			// Lua only sends what changed; reject anything that is not a number.
			'hud:update': (value): value is Partial<Hud> =>
				typeof value === 'object' && value !== null && Object.values(value).every(is_number)
		}
	}
});

/**
 * Outside FiveM (vite dev server), simulates client.lua so the page can be developed in a browser.
 * Call it after mounting: messages emitted before a component listens are not replayed.
 */
export function startBrowserMocks() {
	if (bridge.inNui) return;
	bridge.mock.callback('demo:greet', ({ name }) => ({
		message: `Hello ${name || 'browser'}, from the mock (no Lua outside FiveM)`
	}));
	bridge.mock.emit('sfx:visible', true);
	let tick = 0;
	setInterval(() => {
		tick++;
		bridge.mock.emit('hud:update', {
			health: 60 + Math.round(40 * Math.abs(Math.sin(tick / 20))),
			armour: 50,
			speed: Math.round(80 + 40 * Math.sin(tick / 10))
		});
	}, 50);
}
