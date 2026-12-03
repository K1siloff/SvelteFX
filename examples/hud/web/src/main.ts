import { mount } from 'svelte';
import App from './App.svelte';
import { bridge, startBrowserMocks } from './bridge.js';

// Outside FiveM, a background to read the HUD against (in game the page is transparent).
document.documentElement.classList.toggle('browser', !bridge.inNui);

mount(App, { target: document.getElementById('app')! });
startBrowserMocks();

// Lua held every message sent while the page was loading; this releases them.
void bridge.ready();
