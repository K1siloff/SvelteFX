import { mount } from 'svelte';
import App from './App.svelte';
import { bridge, startBrowserMocks } from './bridge.js';

mount(App, { target: document.getElementById('app')! });
startBrowserMocks();

// Lua held every message sent while the page was loading; this releases them.
void bridge.ready();
