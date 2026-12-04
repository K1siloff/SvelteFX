// Checks that importing one feature of @sveltefx/fivem-bridge or @sveltefx/kit bundles only what
// that feature needs, and that each import stays within its size budget (minified + gzip, as a
// library build: whitespace is kept, so app bundles are smaller). Budgets are about 10% above the
// current sizes: raise one deliberately when a feature needs it.
// Runs against the built packages: `pnpm build` first.
//
//   node scripts/check-treeshake.mjs

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(path.join(root, 'packages/vite-plugin/package.json'));
const { build } = await import(pathToFileURL(require.resolve('vite')).href);

const BRIDGE = path.join(root, 'packages/fivem-bridge/dist/index.js');
const TESTING = path.join(root, 'packages/fivem-bridge/dist/testing.js');
const KIT = path.join(root, 'packages/kit/dist/index.js');

/** Top-level functions of each module, as they appear in an unminified bundle. */
const MARKERS = {
	bridge: 'function createBridge',
	forward: 'function forwardErrors',
	testing: 'function createTestBridge',
	router: 'function createRouter',
	resource: 'function createResource',
	state: 'function createState',
	form: 'function createForm',
	notifications: 'function createNotifications',
	virtual: 'function virtualRange',
	virtualizer: 'function createVirtualizer',
	animate: 'function springGenerator',
	gestures: 'function draggable',
	layout: 'function layout(',
	storage: 'function kvpStorage',
	focus: 'function focusTrap',
	motion: 'function currentMotion',
	component_devtools: 'function installComponentDevtools',
	leaks: 'function installLeakDetection',
	glass: 'data-liquid-glass'
};

/** Each case: what it imports, what must be in the bundle, and its gzip budget in bytes. */
const CASES = [
	{
		name: 'createBridge',
		code: `export { createBridge } from ${JSON.stringify(BRIDGE)};`,
		has: ['bridge'],
		budget: 5900
	},
	{
		name: 'createBridge + forwardErrors',
		code: `export { createBridge, forwardErrors } from ${JSON.stringify(BRIDGE)};`,
		has: ['bridge', 'forward'],
		budget: 6450
	},
	{
		name: 'createTestBridge',
		code: `export { createTestBridge } from ${JSON.stringify(TESTING)};`,
		has: ['testing', 'bridge'],
		budget: 6450
	},
	{
		name: 'kit: createRouter',
		code: `export { createRouter, link } from ${JSON.stringify(KIT)};`,
		has: ['router'],
		budget: 2150
	},
	{
		name: 'kit: createResource',
		code: `export { createResource } from ${JSON.stringify(KIT)};`,
		has: ['resource'],
		budget: 1900
	},
	{
		name: 'kit: createState',
		code: `export { createState } from ${JSON.stringify(KIT)};`,
		has: ['state'],
		budget: 1750
	},
	{
		name: 'kit: createForm',
		code: `export { createForm } from ${JSON.stringify(KIT)};`,
		has: ['form'],
		budget: 1350
	},
	{
		name: 'kit: createNotifications',
		code: `export { createNotifications } from ${JSON.stringify(KIT)};`,
		has: ['notifications'],
		budget: 1000
	},
	{
		name: 'kit: virtualRange',
		code: `export { virtualRange } from ${JSON.stringify(KIT)};`,
		has: ['virtual'],
		budget: 400
	},
	{
		name: 'kit: createVirtualizer',
		code: `export { createVirtualizer } from ${JSON.stringify(KIT)};`,
		has: ['virtualizer'],
		budget: 1100
	},
	{
		name: 'kit: animate',
		code: `export { animate } from ${JSON.stringify(KIT)};`,
		has: ['animate', 'motion'],
		budget: 3100
	},
	{
		name: 'kit: animated, draggable',
		code: `export { animated, draggable } from ${JSON.stringify(KIT)};`,
		has: ['animate', 'gestures', 'motion'],
		budget: 5900
	},
	{
		name: 'kit: layout',
		code: `export { layout } from ${JSON.stringify(KIT)};`,
		has: ['animate', 'layout', 'motion'],
		budget: 4500
	},
	{
		name: 'kit: transitions',
		code: `export { slideFx, popFx, fadeFx, flipFx, motionPreference } from ${JSON.stringify(KIT)};`,
		has: ['motion'],
		budget: 1000
	},
	{
		name: 'kit: installComponentDevtools',
		code: `export { installComponentDevtools } from ${JSON.stringify(KIT)};`,
		has: ['component_devtools'],
		// development only (not in production pages); includes the per-value update causes
		budget: 1400
	},
	{
		name: 'kit: installLeakDetection',
		code: `export { installLeakDetection } from ${JSON.stringify(KIT)};`,
		has: ['leaks', 'component_devtools'],
		// development only, like the component DevTools it builds on
		budget: 4300
	},
	{
		name: 'kit: glass',
		code: `export { glass } from ${JSON.stringify(KIT)};`,
		has: ['glass'],
		// WebGL engine and shaders: only in pages that use glass. The masked pipeline (GTA V Enhanced hands
		// WebGL a game image that already holds the NUI: the panels are cut out and the hole refilled) adds
		// four shaders and the marker check, about 1.3 kB
		budget: 11200
	}
];

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sveltefx-treeshake-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
let counter = 0;

async function bundle(code, minify) {
	const entry = path.join(temp, `entry-${counter++}.js`);
	fs.writeFileSync(entry, code);
	const result = await build({
		configFile: false,
		root: temp,
		logLevel: 'silent',
		build: {
			write: false,
			minify: minify ? 'esbuild' : false,
			target: 'es2022',
			lib: { entry, formats: ['es'], fileName: 'entry' },
			rollupOptions: { external: ['svelte', /^svelte\//] }
		}
	});
	const output = (Array.isArray(result) ? result[0] : result).output;
	return output
		.filter((file) => file.type === 'chunk')
		.map((file) => file.code)
		.join(String.fromCharCode(10));
}

let failed = false;
for (const entry of CASES) {
	const plain = await bundle(entry.code, false);
	const minified = await bundle(entry.code, true);
	const gzip = zlib.gzipSync(minified, { level: 9 }).length;
	const present = Object.keys(MARKERS).filter((key) => plain.includes(MARKERS[key]));
	const missing = entry.has.filter((key) => !present.includes(key));
	const extra = present.filter((key) => !entry.has.includes(key));
	const over = gzip > entry.budget;
	const ok = missing.length === 0 && extra.length === 0 && !over;
	if (!ok) failed = true;
	console.log(
		`${ok ? 'ok  ' : 'FAIL'} ${entry.name.padEnd(32)} ${String(gzip).padStart(5)} B gzip (budget ${entry.budget})` +
			(extra.length ? `  unexpected: ${extra.join(', ')}` : '') +
			(missing.length ? `  missing: ${missing.join(', ')}` : '')
	);
}

if (failed) {
	console.error('\ntree-shaking or size budget check failed');
	process.exit(1);
}
