import { createBridge, type BridgeContract, type NuiStore } from '@sveltefx/fivem-bridge';

/** `oxygen` is -1 on the surface. */
export interface Status {
	health: number;
	armour: number;
	oxygen: number;
	talking: boolean;
}

/** `speed` in m/s, `rpm` from 0 to 1, `gear` 0 for reverse, `fuel` -1 without a tank. */
export interface Vehicle {
	speed: number;
	rpm: number;
	gear: number;
	fuel: number;
	engine: number;
}

/** `heading`: compass bearing in degrees, clockwise from north. */
export interface Location {
	street: string;
	crossing: string;
	zone: string;
	heading: number;
}

export type Units = 'kmh' | 'mph';

/** Everything client.lua sends. Lua sends only the fields that changed: the stores merge them. */
export interface Contract extends BridgeContract {
	events: {
		'hud:status': Partial<Status>;
		/** A whole vehicle when entering it, then what changed, `undefined` when leaving it. */
		'hud:vehicle': Partial<Vehicle> | undefined;
		'hud:location': Partial<Location>;
		'hud:units': Units;
	};
	callbacks: Record<never, never>;
}

const is_record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** Accepts an object whose present fields have the type of the matching field of `shape`. */
function partial_of<T extends object>(shape: { [K in keyof T]: 'number' | 'string' | 'boolean' }) {
	return (value: unknown): value is Partial<T> =>
		is_record(value) &&
		Object.entries(value).every(
			([key, field]) =>
				key in shape &&
				typeof field === shape[key as keyof T] &&
				(typeof field !== 'number' || Number.isFinite(field))
		);
}

export const bridge = createBridge<Contract>({
	inspect: import.meta.env.DEV,
	validators: {
		events: {
			'hud:status': partial_of<Status>({
				health: 'number',
				armour: 'number',
				oxygen: 'number',
				talking: 'boolean'
			}),
			'hud:vehicle': (value): value is Partial<Vehicle> | undefined =>
				value === undefined ||
				value === null ||
				partial_of<Vehicle>({
					speed: 'number',
					rpm: 'number',
					gear: 'number',
					fuel: 'number',
					engine: 'number'
				})(value),
			'hud:location': partial_of<Location>({
				street: 'string',
				crossing: 'string',
				zone: 'string',
				heading: 'number'
			}),
			'hud:units': (value): value is Units => value === 'kmh' || value === 'mph'
		}
	}
});

// Lua sends differences: merged into the last value, applied at most once per frame. A merged
// store keeps every field of its initial value, hence the whole types.
export const status = bridge.store(
	'hud:status',
	{ health: 100, armour: 0, oxygen: -1, talking: false },
	{ mode: 'merge' }
) as NuiStore<Status>;
export const vehicle = bridge.store('hud:vehicle', undefined, { mode: 'merge' });
export const location = bridge.store(
	'hud:location',
	{ street: '', crossing: '', zone: '', heading: 0 },
	{ mode: 'merge' }
) as NuiStore<Location>;
export const units = bridge.store('hud:units', 'kmh');

const STREETS = [
	['Vespucci Blvd', 'San Andreas Ave', 'Pillbox Hill'],
	['Power St', 'Alta St', 'Downtown Vinewood'],
	['Great Ocean Hwy', '', 'Pacific Bluffs'],
	['Route 68', 'Joshua Rd', 'Grand Senora Desert']
] as const;

/**
 * Outside FiveM (vite dev server), simulates client.lua: a drive that accelerates, shifts gears,
 * brakes and stops, a turning camera, a dive now and then. Messages carry differences, as in Lua.
 */
export function startBrowserMocks() {
	if (bridge.inNui) return;
	bridge.mock.emit('hud:units', 'kmh');
	bridge.mock.emit('sfx:visible', true);
	let tick = 0;
	let fuel = 72;
	setInterval(() => {
		tick++;
		const cycle = tick % 600; // 30 s: 20 s driving, 10 s on foot
		if (cycle < 400) {
			const throttle = Math.max(0, Math.sin((cycle / 400) * Math.PI));
			const speed = Math.round(throttle * 52 * 10) / 10; // m/s, up to ~187 km/h
			const gear = speed < 0.5 ? 1 : Math.min(6, 1 + Math.floor(speed / 9));
			const rpm = speed < 0.5 ? 0.2 : 0.25 + 0.7 * ((speed % 9) / 9);
			fuel = Math.max(0, fuel - 0.01);
			bridge.mock.emit('hud:vehicle', {
				speed,
				rpm: Math.round(rpm * 50) / 50,
				gear,
				fuel: Math.round(fuel * 10) / 10,
				engine: cycle > 300 ? 32 : 94
			});
		} else if (cycle === 400) {
			bridge.mock.emit('hud:vehicle', undefined);
		}
		const diving = cycle > 460 && cycle < 560;
		bridge.mock.emit('hud:status', {
			health: 60 + Math.round(40 * Math.abs(Math.cos(tick / 90))),
			armour: cycle < 300 ? 75 : 40,
			oxygen: diving ? Math.round((1 - (cycle - 460) / 100) * 100) : -1,
			talking: Math.floor(tick / 40) % 3 === 0
		});
		const [street, crossing, zone] = STREETS[Math.floor(tick / 200) % STREETS.length];
		bridge.mock.emit('hud:location', {
			street,
			crossing,
			zone,
			heading: Math.round((tick * 1.5) % 360)
		});
	}, 50);
}
