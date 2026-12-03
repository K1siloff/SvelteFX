import { forwardErrors } from '@sveltefx/fivem-bridge';
import { installComponentDevtools, installLeakDetection } from '@sveltefx/kit';
import { mount } from 'svelte';
import App from './App.svelte';
import { bridge, startBrowserMocks } from './bridge.js';

// Components, Profiler and Leaks tabs of the DevTools (development builds only).
if (import.meta.env.DEV) {
	installComponentDevtools();
	installLeakDetection({ bridges: [bridge] });
}
mount(App, { target: document.getElementById('app')! });
startBrowserMocks();

// In game, page errors are printed in the F8 console (they would only be in nui_devtools).
forwardErrors(bridge);

// Lua held every message sent while the page was loading; this releases them.
void bridge.ready();
