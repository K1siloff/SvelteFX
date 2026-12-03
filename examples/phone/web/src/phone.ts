import {
	createNotifications,
	createRouter,
	createState,
	kvpStorage,
	motionPreference,
	nuiResource,
	type MotionPreference
} from '@sveltefx/kit';
import { bridge } from './bridge.js';

// Pages load on first visit (each one is its own chunk in dist/).
export const router = createRouter({
	routes: {
		'/': { load: () => import('./pages/Home.svelte'), meta: { title: 'Home' } },
		'/messages': { load: () => import('./pages/Contacts.svelte'), meta: { title: 'Messages' } },
		'/messages/:contact': {
			load: () => import('./pages/Conversation.svelte'),
			meta: { title: 'Messages' }
		},
		'/bank': { load: () => import('./pages/Bank.svelte'), meta: { title: 'Bank' } },
		'/settings': { load: () => import('./pages/Settings.svelte'), meta: { title: 'Settings' } },
		'*': { load: () => import('./pages/Home.svelte'), meta: { title: 'Home' } }
	}
});
// Lua: SvelteFX.send("router:navigate", "/bank")
router.listen(bridge, 'router:navigate');

export const WALLPAPERS = {
	dusk: 'linear-gradient(160deg, #1e1b4b, #7c3aed 55%, #f472b6)',
	ocean: 'linear-gradient(160deg, #082f49, #0369a1 55%, #2dd4bf)',
	forest: 'linear-gradient(160deg, #052e16, #15803d 55%, #a3e635)'
} as const;

// Saved in the resource KVP (SvelteFX.enableStorage() in client.lua), with undo/redo.
export const settings = createState(
	{
		wallpaper: 'dusk' as keyof typeof WALLPAPERS,
		clock24: true,
		motion: 'system' as MotionPreference
	},
	{
		name: 'phone-settings',
		history: 20,
		persist: { storage: kvpStorage(bridge), key: 'phone-settings', version: 1 }
	}
);

// Dialogs, notifications and lists of the kit follow the player's animation setting.
settings.subscribe((value) => motionPreference.set(value.motion));

export const contacts = nuiResource(bridge, 'contacts:list', { staleTime: 60_000 });
export const account = nuiResource(bridge, 'bank:account');
export const notifications = createNotifications({ max: 3, duration: 3500 });

export function format_time(time: number, clock24: boolean) {
	return new Date(time).toLocaleTimeString('en-GB', {
		hour: '2-digit',
		minute: '2-digit',
		hour12: !clock24
	});
}
