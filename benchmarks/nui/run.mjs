// SvelteFX vs official Svelte vs React on FiveM NUI workloads.
//
//   pnpm --filter sveltefx-bench-nui bench            (7 runs per scenario)
//   BENCH_RUNS=15 pnpm --filter sveltefx-bench-nui bench
//
// Every app receives the same messages, sent with window.postMessage like SendNUIMessage
// delivers them, one task per message. Each scenario ends by checking that the DOM shows
// exactly the expected final state, so an app cannot win by skipping updates.
// Main-thread time comes from Chromium's own counters (CDP Performance.getMetrics).

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { chromium } from 'playwright';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUNS = Number(process.env.BENCH_RUNS ?? 7);
// sveltefx-runtime: the Svelte app unchanged (plain listener, no bridge) built with the SvelteFX
// compiler and runtime, to show what the fork alone changes.
const APPS = ['sveltefx', 'sveltefx-runtime', 'svelte', 'react'];
const LABELS = {
	sveltefx: 'SvelteFX',
	'sveltefx-runtime': 'SvelteFX runtime only',
	svelte: 'Svelte 5.60.0',
	react: 'React 19.3.1'
};

// Scenarios where each app receives what its own Lua side sends (SvelteFX batches per tick).
const STACK_SCENARIOS = new Set(['hud-stack', 'inventory-stack']);
const ONLY = process.env.BENCH_ONLY?.split(',');

const SCENARIOS = {
	'hud-stream': {
		title: 'HUD stream: 8 fields, one message each, every frame (300 frames, 2400 messages)'
	},
	'hud-burst': {
		title:
			'HUD burst: the game sends faster than the page renders, 4 messages per field per frame (300 frames, 9600 messages)'
	},
	'hud-stack': {
		title:
			'HUD full stack: same game updates as hud-stream, each app receiving what its own Lua side sends. ' +
			'Svelte and React: one SendNUIMessage per field (8 per frame). SvelteFX: sveltefx.lua SvelteFX.queue, one batched message per tick.'
	},
	'inventory-patch': {
		title: 'Inventory patches: 500 slots, 4 slot updates per frame (300 frames, 1200 messages)'
	},
	'inventory-stack': {
		title:
			'Inventory full stack: same slot updates as inventory-patch, each app receiving what its own Lua side sends. ' +
			'Svelte and React: one SendNUIMessage per slot update (4 per frame). SvelteFX: SvelteFX.queue(name, data, false), one batched message per tick keeping every update.'
	},
	'inventory-replace': {
		title: 'Inventory resent whole: 500 slots, 10 changed, once per frame (60 frames)'
	},
	'open-close': {
		title: 'Panel open/close: 100-row panel toggled every frame (201 toggles)'
	}
};

// ---------------------------------------------------------------- build & serve

async function build_apps() {
	const sizes = {};
	for (const app of APPS) {
		const root = path.join(here, 'apps', app);
		await build({ root, configFile: path.join(root, 'vite.config.js'), logLevel: 'error' });
		let raw = 0;
		let gzip = 0;
		let brotli = 0;
		const assets = path.join(root, 'dist', 'assets');
		for (const file of fs.readdirSync(assets).filter((f) => f.endsWith('.js'))) {
			const buffer = fs.readFileSync(path.join(assets, file));
			raw += buffer.length;
			gzip += zlib.gzipSync(buffer, { level: 9 }).length;
			brotli += zlib.brotliCompressSync(buffer).length;
		}
		sizes[app] = { raw, gzip, brotli };
	}
	return sizes;
}

function serve(dir) {
	const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
	const server = http.createServer((req, res) => {
		const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
		const file = path.join(dir, url === '/' ? 'index.html' : url);
		if (!file.startsWith(dir) || !fs.existsSync(file)) {
			res.writeHead(404).end();
			return;
		}
		res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => resolve(server));
	});
}

// ---------------------------------------------------------------- in-page driver

/** Runs in the page. Sets up state (not measured), then returns a function that runs the scenario. */
function driver({ scenario, fields, transport }) {
	const post = (action, data) => window.postMessage({ action, data }, '*');
	const seqs = {};
	// What sveltefx.lua's SvelteFX.queue + flush sends: one envelope per tick.
	const post_batch = (entries) =>
		window.postMessage(
			{
				__sfx: 1,
				batch: entries.map(([action, data]) => ({
					action,
					data,
					seq: (seqs[action] = (seqs[action] ?? 0) + 1)
				}))
			},
			'*'
		);
	const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

	let seed = 42;
	const random = () => {
		// mulberry32: same sequence in every app
		seed |= 0;
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};

	async function until(check, label) {
		const start = performance.now();
		while (!check()) {
			if (performance.now() - start > 15000) throw new Error(`final state never reached: ${label}`);
			await frame();
		}
	}

	const inventory = (counts) =>
		counts.map((count, slot) => ({ slot, name: `Item ${slot}`, count }));
	const row_counts = () =>
		Array.from(document.querySelectorAll('#inv li b'), (b) => Number(b.textContent));
	const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

	let counts = Array.from({ length: 500 }, (_, i) => i % 7);

	const setup = async () => {
		if (scenario.startsWith('inventory')) {
			post('inventory:set', inventory(counts));
			await until(() => same(row_counts(), counts), 'inventory setup');
		}
		await frame();
		await frame();
	};

	const scenarios = {
		async 'hud-stream'() {
			let last = {};
			for (let t = 0; t < 300; t++) {
				await frame();
				fields.forEach((field, i) => {
					const value = field === 'street' ? `Street ${t}` : t * 8 + i;
					last[field] = String(value);
					post(`hud:${field}`, value);
				});
			}
			await until(
				() =>
					fields.every((f) => document.querySelector(`[data-k="${f}"]`)?.textContent === last[f]),
				'hud'
			);
		},
		async 'hud-burst'() {
			let last = {};
			for (let t = 0; t < 300; t++) {
				await frame();
				for (let k = 0; k < 4; k++) {
					fields.forEach((field, i) => {
						const value = field === 'street' ? `Street ${t}-${k}` : (t * 4 + k) * 8 + i;
						last[field] = String(value);
						post(`hud:${field}`, value);
					});
				}
			}
			await until(
				() =>
					fields.every((f) => document.querySelector(`[data-k="${f}"]`)?.textContent === last[f]),
				'hud burst'
			);
		},
		async 'hud-stack'() {
			let last = {};
			for (let t = 0; t < 300; t++) {
				await frame();
				const entries = fields.map((field, i) => {
					const value = field === 'street' ? `Street ${t}` : t * 8 + i;
					last[field] = String(value);
					return [`hud:${field}`, value];
				});
				if (transport === 'sveltefx') post_batch(entries);
				else for (const [action, data] of entries) post(action, data);
			}
			await until(
				() =>
					fields.every((f) => document.querySelector(`[data-k="${f}"]`)?.textContent === last[f]),
				'hud stack'
			);
		},
		async 'inventory-patch'() {
			let n = 1000;
			for (let t = 0; t < 300; t++) {
				await frame();
				for (let k = 0; k < 4; k++) {
					const slot = Math.floor(random() * counts.length);
					counts[slot] = n++;
					post('inventory:slot', { slot, count: counts[slot] });
				}
			}
			await until(() => same(row_counts(), counts), 'inventory patch');
		},
		async 'inventory-stack'() {
			let n = 1000;
			for (let t = 0; t < 300; t++) {
				await frame();
				const entries = [];
				for (let k = 0; k < 4; k++) {
					const slot = Math.floor(random() * counts.length);
					counts[slot] = n++;
					entries.push(['inventory:slot', { slot, count: counts[slot] }]);
				}
				if (transport === 'sveltefx') post_batch(entries);
				else for (const [action, data] of entries) post(action, data);
			}
			await until(() => same(row_counts(), counts), 'inventory stack');
		},
		async 'inventory-replace'() {
			let n = 1000;
			for (let t = 0; t < 60; t++) {
				await frame();
				counts = counts.slice();
				for (let k = 0; k < 10; k++) counts[Math.floor(random() * counts.length)] = n++;
				post('inventory:set', inventory(counts));
			}
			await until(() => same(row_counts(), counts), 'inventory replace');
		},
		async 'open-close'() {
			for (let t = 0; t <= 200; t++) {
				await frame();
				post('panel:visible', t % 2 === 0);
			}
			await until(() => document.querySelectorAll('#panel li').length === 100, 'panel open');
		}
	};

	window.__bench = {
		setup,
		async run() {
			let mutations = 0;
			const observer = new MutationObserver((records) => (mutations += records.length));
			observer.observe(document.body, {
				subtree: true,
				childList: true,
				characterData: true,
				attributes: true
			});
			const start = performance.now();
			await scenarios[scenario]();
			const elapsed = performance.now() - start;
			observer.disconnect();
			return { elapsed, mutations };
		}
	};
}

// ---------------------------------------------------------------- measurement

const METRICS = [
	'TaskDuration',
	'ScriptDuration',
	'RecalcStyleDuration',
	'LayoutDuration',
	'JSHeapUsedSize'
];

async function metrics(cdp) {
	const { metrics } = await cdp.send('Performance.getMetrics');
	return Object.fromEntries(
		metrics.filter((m) => METRICS.includes(m.name)).map((m) => [m.name, m.value])
	);
}

async function open(browser, url) {
	const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	const page = await context.newPage();
	const errors = [];
	page.on('pageerror', (error) => errors.push(String(error)));
	await page.goto(url);
	await page.waitForFunction(() => typeof window.__mounted === 'number');
	// React and Svelte attach their listeners in effects that run right after mount.
	await page.waitForTimeout(100);
	return { context, page, errors };
}

async function run_scenario(browser, url, scenario, app) {
	const { context, page, errors } = await open(browser, url);
	try {
		const { FIELDS } = await import('./shared/spec.js');
		const transport = STACK_SCENARIOS.has(scenario) && app === 'sveltefx' ? 'sveltefx' : 'plain';
		await page.evaluate(driver, { scenario, fields: FIELDS, transport });
		await page.evaluate(() => window.__bench.setup());
		const cdp = await context.newCDPSession(page);
		await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
		await cdp.send('HeapProfiler.collectGarbage');
		const before = await metrics(cdp);
		const { elapsed, mutations } = await page.evaluate(() => window.__bench.run());
		const after = await metrics(cdp);
		if (errors.length) throw new Error(errors.join('\n'));
		const ms = (key) => (after[key] - before[key]) * 1000;
		return {
			task: ms('TaskDuration'),
			script: ms('ScriptDuration'),
			style_layout: ms('RecalcStyleDuration') + ms('LayoutDuration'),
			mutations,
			heap: after.JSHeapUsedSize / 1024 / 1024,
			elapsed
		};
	} finally {
		await context.close();
	}
}

async function run_startup(browser, url) {
	const { context, page } = await open(browser, url);
	try {
		return { mounted: await page.evaluate(() => window.__mounted) };
	} finally {
		await context.close();
	}
}

const median = (values) => {
	const sorted = values.slice().sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

function summarize(samples) {
	const keys = Object.keys(samples[0]);
	return Object.fromEntries(
		keys.map((key) => {
			const values = samples.map((s) => s[key]);
			return [key, { median: median(values), min: Math.min(...values), max: Math.max(...values) }];
		})
	);
}

// ---------------------------------------------------------------- report

function environment(browser) {
	const sh = (cmd) => {
		try {
			return execSync(cmd, { cwd: here, encoding: 'utf8' }).trim();
		} catch {
			return 'unknown';
		}
	};
	return {
		date: new Date().toISOString(),
		commit: sh('git rev-parse --short HEAD'),
		os: `${os.type()} ${os.release()} (${os.arch()})`,
		cpu: os.cpus()[0]?.model.trim() ?? 'unknown',
		cores: os.cpus().length,
		memory_gb: Math.round(os.totalmem() / 1024 ** 3),
		node: process.version,
		browser: `Chromium ${browser.version()} (headless, Playwright)`,
		runs: RUNS
	};
}

function markdown({ env, sizes, results, startup }) {
	const f = (n, digits = 1) => n.toFixed(digits);
	const lines = [];
	lines.push('# NUI benchmark results', '');
	lines.push(
		'Generated by `benchmarks/nui/run.mjs`. Lower is better everywhere. Values are medians of',
		`${env.runs} runs (min–max in brackets). "Main thread" is Chromium's TaskDuration: all work`,
		'done on the UI thread (scripts, style, layout) while the scenario ran.',
		''
	);
	lines.push('| Environment | |', '|---|---|');
	for (const [key, value] of Object.entries(env)) lines.push(`| ${key} | ${value} |`);
	lines.push('');

	for (const [scenario, { title }] of Object.entries(SCENARIOS)) {
		if (!results[scenario]) continue;
		lines.push(`## ${scenario}`, '', title, '');
		lines.push(
			'| | Main thread (ms) | Script (ms) | Style + layout (ms) | DOM mutations | vs Svelte | vs React |'
		);
		lines.push('|---|---|---|---|---|---|---|');
		const base_svelte = results[scenario].svelte.task.median;
		const base_react = results[scenario].react.task.median;
		for (const app of APPS) {
			const r = results[scenario][app];
			const ratio = (base) => `${f(r.task.median / base, 2)}×`;
			lines.push(
				`| ${LABELS[app]} | ${f(r.task.median)} [${f(r.task.min)}–${f(r.task.max)}] | ${f(r.script.median)} | ${f(r.style_layout.median)} | ${Math.round(r.mutations.median)} | ${ratio(base_svelte)} | ${ratio(base_react)} |`
			);
		}
		lines.push('');
	}

	lines.push('## Startup and bundle', '');
	lines.push(
		'"SvelteFX runtime only" is the Svelte app of this benchmark, file for file (its own message',
		'listener, no bridge), built with the SvelteFX compiler and runtime. "SvelteFX" adds',
		'@sveltefx/fivem-bridge: frame coalescing, inventory diffing, Lua batches.',
		''
	);
	lines.push(
		'| | Mounted at (ms after navigation) | JS raw (kB) | JS gzip (kB) | JS brotli (kB) |'
	);
	lines.push('|---|---|---|---|---|');
	for (const app of APPS) {
		const s = sizes[app];
		lines.push(
			`| ${LABELS[app]} | ${f(startup[app].mounted.median)} [${f(startup[app].mounted.min)}–${f(startup[app].mounted.max)}] | ${f(s.raw / 1024)} | ${f(s.gzip / 1024)} | ${f(s.brotli / 1024)} |`
		);
	}
	lines.push('');
	return lines.join('\n');
}

// ---------------------------------------------------------------- main

// The functions above are shared with profile.mjs, which imports this file without running it.
export { driver, open, serve, SCENARIOS, STACK_SCENARIOS };

async function main() {
	const sizes = await build_apps();
	const servers = {};
	for (const app of APPS) servers[app] = await serve(path.join(here, 'apps', app, 'dist'));
	const url = (app) => `http://127.0.0.1:${servers[app].address().port}/`;

	const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
	const env = environment(browser);
	const results = {};
	const startup = {};

	try {
		for (const scenario of Object.keys(SCENARIOS).filter((s) => !ONLY || ONLY.includes(s))) {
			const samples = Object.fromEntries(APPS.map((app) => [app, []]));
			for (let run = 0; run < RUNS; run++) {
				// rotate the order so no app always runs first (cold) or last
				const order = APPS.map((_, i) => APPS[(i + run) % APPS.length]);
				for (const app of order)
					samples[app].push(await run_scenario(browser, url(app), scenario, app));
			}
			results[scenario] = Object.fromEntries(APPS.map((app) => [app, summarize(samples[app])]));
			console.log(
				`${scenario}: ` +
					APPS.map((a) => `${a} ${results[scenario][a].task.median.toFixed(1)} ms`).join(' | ')
			);
		}

		const startup_samples = Object.fromEntries(APPS.map((app) => [app, []]));
		for (let run = 0; run < RUNS; run++) {
			for (const app of APPS) startup_samples[app].push(await run_startup(browser, url(app)));
		}
		for (const app of APPS) startup[app] = summarize(startup_samples[app]);
	} finally {
		await browser.close();
		for (const server of Object.values(servers)) server.close();
	}

	const out = path.join(here, 'results');
	fs.mkdirSync(out, { recursive: true });
	const report = { env, sizes, results, startup };
	// A run limited with BENCH_ONLY never replaces the full results.
	const base_name = ONLY ? 'partial' : 'latest';
	fs.writeFileSync(path.join(out, `${base_name}.json`), JSON.stringify(report, null, '\t') + '\n');
	fs.writeFileSync(path.join(out, `${base_name}.md`), markdown(report));
	console.log(`\nwritten ${path.relative(process.cwd(), path.join(out, `${base_name}.md`))}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
	await main();
