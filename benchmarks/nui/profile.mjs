// Where the main-thread time and the allocations of each NUI benchmark scenario go, for the
// SvelteFX app, the same Svelte app built with SvelteFX (runtime only) and the official Svelte app: CPU profile (self time per function) and sampled
// allocations (including objects already collected), on builds that are not minified so that
// functions keep their names. The scenarios and the in-page driver are those of run.mjs.
//
//   node profile.mjs            (3 runs per scenario and app, summed)
//   PROFILE_RUNS=5 node profile.mjs
//
// Writes results/profile.md and results/profile.json. Profiling slows the page down: compare
// shares between apps, not these times with run.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';
import { driver, open, serve, SCENARIOS, STACK_SCENARIOS } from './run.mjs';
import { FIELDS } from './shared/spec.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUNS = Number(process.env.PROFILE_RUNS ?? 3);
const APPS = process.env.PROFILE_APPS?.split(',') ?? ['sveltefx', 'sveltefx-runtime', 'svelte'];
const LABELS = {
	sveltefx: 'SvelteFX',
	'sveltefx-runtime': 'SvelteFX runtime only',
	svelte: 'Svelte 5.60.0'
};
const TOP = 10;

/** Groups a profiled function by where it comes from, using the module it was bundled from. */
function origin(node) {
	const name = node.callFrame.functionName;
	if (['(garbage collector)', '(program)', '(idle)', '(root)'].includes(name)) return name;
	return node.callFrame.url ? 'JavaScript' : 'browser (native)';
}

async function profile_once(browser, url, scenario, app) {
	const { context, page, errors } = await open(browser, url);
	try {
		const transport = STACK_SCENARIOS.has(scenario) && app === 'sveltefx' ? 'sveltefx' : 'plain';
		await page.evaluate(driver, { scenario, fields: FIELDS, transport });
		await page.evaluate(() => window.__bench.setup());
		const cdp = await context.newCDPSession(page);
		await cdp.send('HeapProfiler.collectGarbage');
		await cdp.send('Profiler.enable');
		await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
		await cdp.send('HeapProfiler.startSampling', {
			samplingInterval: 4096,
			includeObjectsCollectedByMajorGC: true,
			includeObjectsCollectedByMinorGC: true
		});
		await cdp.send('Profiler.start');
		await page.evaluate(() => window.__bench.run());
		const { profile } = await cdp.send('Profiler.stop');
		const { profile: heap } = await cdp.send('HeapProfiler.stopSampling');
		if (errors.length) throw new Error(errors.join('\n'));
		return { profile, heap };
	} finally {
		await context.close();
	}
}

/** Self time per function (ms) and per origin, from a sampled CPU profile. */
function cpu(profile, totals) {
	const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
	for (let i = 0; i < profile.samples.length; i++) {
		const node = nodes.get(profile.samples[i]);
		const ms = (profile.timeDeltas[i + 1] ?? 0) / 1000;
		const key = node.callFrame.functionName || '(anonymous)';
		const o = origin(node);
		totals.origins[o] = (totals.origins[o] ?? 0) + ms;
		if (o === 'JavaScript' || o === '(garbage collector)') {
			totals.functions[key] = (totals.functions[key] ?? 0) + ms;
		}
	}
}

/** Allocated bytes per function, from a sampled heap profile. */
function allocations(heap, totals) {
	const walk = (node) => {
		const bytes = (node.selfSize ?? 0) || 0;
		if (bytes) {
			const key = node.callFrame.functionName || '(anonymous)';
			totals.allocators[key] = (totals.allocators[key] ?? 0) + bytes;
			totals.allocated += bytes;
		}
		for (const child of node.children ?? []) walk(child);
	};
	walk(heap.head);
}

const builds = {};
for (const app of APPS) {
	const root = path.join(here, 'apps', app);
	const out_dir = path.join(root, 'dist-profile');
	await build({
		root,
		configFile: path.join(root, 'vite.config.js'),
		logLevel: 'error',
		build: { outDir: out_dir, emptyOutDir: true, minify: false }
	});
	builds[app] = await serve(out_dir);
}
const url = (app) => `http://127.0.0.1:${builds[app].address().port}/`;

const browser = await chromium.launch();
const results = {};
try {
	for (const scenario of Object.keys(SCENARIOS)) {
		results[scenario] = {};
		for (const app of APPS) {
			const totals = { origins: {}, functions: {}, allocators: {}, allocated: 0 };
			for (let run = 0; run < RUNS; run++) {
				const { profile, heap } = await profile_once(browser, url(app), scenario, app);
				cpu(profile, totals);
				allocations(heap, totals);
			}
			results[scenario][app] = totals;
		}
		console.log(`profiled ${scenario}`);
	}
} finally {
	await browser.close();
	for (const server of Object.values(builds)) server.close();
	for (const app of APPS) {
		fs.rmSync(path.join(here, 'apps', app, 'dist-profile'), { recursive: true, force: true });
	}
}

const f = (n, d = 1) =>
	n.toLocaleString('en', { maximumFractionDigits: d, minimumFractionDigits: d });
const top = (record, n = TOP) =>
	Object.entries(record)
		.sort((a, b) => b[1] - a[1])
		.slice(0, n);
const lines = [
	'# Where the time and the allocations go',
	'',
	`Generated by \`benchmarks/nui/profile.mjs\`: each scenario of the NUI benchmark run ${RUNS} times per app under the Chromium CPU profiler (100 µs sampling) and the sampling heap profiler (every object counted, collected or not), on builds that are not minified. Times are summed over the runs and inflated by profiling: compare shares between apps, not these times with \`run.mjs\`.`,
	''
];
for (const [scenario, apps] of Object.entries(results)) {
	lines.push(`## ${scenario}`, '', SCENARIOS[scenario].title, '');
	lines.push(
		'| | JavaScript (ms) | Garbage collector (ms) | Native / browser (ms) | Allocated (kB) |',
		'| --- | ---: | ---: | ---: | ---: |'
	);
	for (const app of APPS) {
		const t = apps[app];
		lines.push(
			`| ${LABELS[app]} | ${f(t.origins.JavaScript ?? 0)} | ${f(t.origins['(garbage collector)'] ?? 0)} | ${f((t.origins['browser (native)'] ?? 0) + (t.origins['(program)'] ?? 0))} | ${f(t.allocated / 1024, 0)} |`
		);
	}
	for (const app of APPS) {
		const t = apps[app];
		lines.push(
			'',
			`**${LABELS[app]}**: most self time, then most allocated bytes`,
			'',
			'| Function | Self (ms) | | Function | Allocated (kB) |',
			'| --- | ---: | --- | --- | ---: |'
		);
		const a = top(t.functions);
		const b = top(t.allocators);
		for (let i = 0; i < TOP; i++) {
			const [fa, ta] = a[i] ?? ['', null];
			const [fb, tb] = b[i] ?? ['', null];
			lines.push(
				`| ${fa ? `\`${fa}\`` : ''} | ${ta == null ? '' : f(ta)} | | ${fb ? `\`${fb}\`` : ''} | ${tb == null ? '' : f(tb / 1024, 0)} |`
			);
		}
	}
	lines.push('');
}
const out = path.join(here, 'results');
fs.writeFileSync(path.join(out, 'profile.md'), lines.join('\n'));
fs.writeFileSync(path.join(out, 'profile.json'), JSON.stringify(results, null, '\t') + '\n');
console.log('written results/profile.md');
