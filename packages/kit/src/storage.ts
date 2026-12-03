import type { Bridge, BridgeContract } from '@sveltefx/fivem-bridge';

/** Where persisted state is kept. Values are JSON strings; methods may be async. */
export interface StorageAdapter {
	get(key: string): string | null | undefined | Promise<string | null | undefined>;
	set(key: string, value: string): void | Promise<void>;
	remove(key: string): void | Promise<void>;
}

/** Keeps values in memory (tests, or state that only has to survive a component remount). */
export function memoryStorage(): StorageAdapter {
	const values = new Map<string, string>();
	return {
		get: (key) => values.get(key),
		set: (key, value) => void values.set(key, value),
		remove: (key) => void values.delete(key)
	};
}

/**
 * `localStorage` of the NUI page. In FiveM it lives in the CEF cache of the player, which is
 * shared by every server and cleared with the cache: prefer `kvpStorage` for anything that matters.
 */
export function localStorageAdapter(
	storage: Storage | undefined = globalThis.localStorage
): StorageAdapter {
	return {
		get: (key) => storage?.getItem(key),
		set: (key, value) => storage?.setItem(key, value),
		remove: (key) => storage?.removeItem(key)
	};
}

/** NUI callbacks answered by `SvelteFX.enableStorage()` in sveltefx.lua. */
export const STORAGE_CALLBACKS = {
	get: 'sfx:kvp:get',
	set: 'sfx:kvp:set',
	remove: 'sfx:kvp:remove'
} as const;

/**
 * Client-side resource KVP (`SetResourceKvp`) through the bridge: survives cache clears and is
 * private to the resource. Requires `SvelteFX.enableStorage()` in the client script. Outside
 * FiveM (browser development) it falls back to `localStorage`.
 */
export function kvpStorage<C extends BridgeContract>(
	bridge: Bridge<C>,
	fallback: StorageAdapter = localStorageAdapter()
): StorageAdapter {
	if (!bridge.inNui) return fallback;
	// The storage callbacks are not part of the user's contract: call them untyped.
	const call = bridge.call as unknown as (name: string, payload: unknown) => Promise<unknown>;
	return {
		get: async (key) => {
			const value = await call(STORAGE_CALLBACKS.get, { key });
			return typeof value === 'string' ? value : null;
		},
		set: async (key, value) => void (await call(STORAGE_CALLBACKS.set, { key, value })),
		remove: async (key) => void (await call(STORAGE_CALLBACKS.remove, { key }))
	};
}
