// Long-session test: a NUI page stays open for hours while menus open and close. This drives the
// production build of examples/phone the way Lua does (`router:navigate` messages, incoming
// `messages:new`) for hundreds of cycles, and reads, after a forced garbage collection, what the
// browser holds: DOM nodes, JS event listeners and JS heap. Pages are created and destroyed on
// every cycle (Conversation is not kept alive), with transitions and notifications running.
//
// Usage: node soak.mjs [cycles=500]. Writes results/soak.md and results/soak.json, and exits with
// 1 if DOM nodes or listeners grew between the first and the last sample.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '../../examples/phone/web');
const dist = path.resolve(here, '../../examples/phone/dist');
const CYCLES = Number(process.argv[2] ?? 500);
const WARMUP = 50;
const SAMPLE_EVERY = 50;
/** One cycle: what a player does with the phone, as Lua drives it. */
const STEPS = [
	'/messages',
	'/messages/alex',
	'/messages',
	'/bank',
	'/settings',
	'/',
	'/messages/sam',
	'/'
];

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
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** The heading each step must show: proof that the page really changed. */
const HEADINGS = {
	'/messages': 'Messages',
	'/messages/alex': 'Alex',
	'/messages/sam': 'Sam',
	'/bank': 'Bank',
	'/settings': 'Settings'
};

/**
 * Runs in the page: `count` cycles, two frames per step (transitions are cut, as by a player).
 * Returns the visible headings after each step of the first cycle.
 */
async function run_cycles({ count, steps, first }) {
	const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
	const seen = [];
	for (let cycle = 0; cycle < count; cycle++) {
		const id = 1_000_000 + first + cycle;
		window.postMessage(
			{
				action: 'messages:new',
				data: { id, contact: 'alex', from: 'alex', text: `ping ${id}`, time: Date.now() }
			},
			'*'
		);
		for (const step of steps) {
			window.postMessage({ action: 'router:navigate', data: step }, '*');
			await frame();
			await frame();
			if (cycle === 0) {
				const headings = [...document.querySelectorAll('.screen h1')]
					.filter((h1) => h1.checkVisibility())
					.map((h1) => h1.textContent.trim());
				seen.push([step, headings]);
			}
		}
	}
	return seen;
}

const mb = (bytes) => bytes / 1024 / 1024;

/**
 * Heap snapshot totals: what V8 compiled (optimized functions, its own tables) apart from the
 * objects of the page, which must not grow.
 */
async function heap_snapshot(cdp) {
	const chunks = [];
	const on_chunk = ({ chunk }) => chunks.push(chunk);
	cdp.on('HeapProfiler.addHeapSnapshotChunk', on_chunk);
	await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
	cdp.off('HeapProfiler.addHeapSnapshotChunk', on_chunk);
	const { snapshot, nodes, strings } = JSON.parse(chunks.join(''));
	const fields = snapshot.meta.node_fields;
	const types = snapshot.meta.node_types[0];
	const [type_at, name_at, size_at] = ['type', 'name', 'self_size'].map((f) => fields.indexOf(f));
	const totals = { engine: { count: 0, size: 0 }, page: { count: 0, size: 0 } };
	for (let i = 0; i < nodes.length; i += fields.length) {
		const type = types[nodes[i + type_at]];
		const engine =
			type === 'code' || (type === 'native' && strings[nodes[i + name_at]].startsWith('system /'));
		const total = engine ? totals.engine : totals.page;
		total.count++;
		total.size += nodes[i + size_at];
	}
	return totals;
}

await build({ root: web, configFile: path.join(web, 'vite.config.ts'), logLevel: 'error' });
const server = await serve(dist);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
page.on('pageerror', (error) => errors.push(String(error)));
const cdp = await page.context().newCDPSession(page);
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForSelector('.screen');

async function sample(cycle, snapshot = false) {
	// let the last transitions and notifications end, then collect garbage twice
	await page.waitForTimeout(4000);
	await cdp.send('HeapProfiler.collectGarbage');
	await cdp.send('HeapProfiler.collectGarbage');
	const { usedSize } = await cdp.send('Runtime.getHeapUsage');
	const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
	const screen = await page.evaluate(() => document.querySelector('.screen')?.textContent ?? '');
	const result = {
		cycle,
		heap: mb(usedSize),
		nodes,
		listeners: jsEventListeners,
		home: /Messages/.test(screen)
	};
	if (snapshot) result.snapshot = await heap_snapshot(cdp);
	return result;
}

const started = performance.now();
await page.evaluate(run_cycles, { count: WARMUP, steps: STEPS, first: 0 });
const samples = [await sample(WARMUP, true)];
let first_cycle = null;
for (let done = WARMUP; done < WARMUP + CYCLES; done += SAMPLE_EVERY) {
	const count = Math.min(SAMPLE_EVERY, WARMUP + CYCLES - done);
	const seen = await page.evaluate(run_cycles, { count, steps: STEPS, first: done });
	first_cycle ??= seen;
	samples.push(await sample(done + count, done + count >= WARMUP + CYCLES));
	const last = samples.at(-1);
	console.log(
		`cycle ${String(last.cycle).padStart(5)}  heap ${last.heap.toFixed(2)} MB  nodes ${last.nodes}  listeners ${last.listeners}`
	);
}
const seconds = (performance.now() - started) / 1000;
const version = browser.version();
await browser.close();
server.close();

const first = samples[0];
const last = samples.at(-1);
const navigations = CYCLES * STEPS.length;
const growth = {
	heap: last.heap - first.heap,
	nodes: last.nodes - first.nodes,
	listeners: last.listeners - first.listeners
};
const missed = first_cycle.filter(
	([step, headings]) => HEADINGS[step] && !headings.includes(HEADINGS[step])
);
for (const [step, headings] of missed) {
	console.error(
		`${step} did not show "${HEADINGS[step]}" (visible: ${headings.join(', ') || 'none'})`
	);
}
const objects = {
	engine: {
		count: last.snapshot.engine.count - first.snapshot.engine.count,
		size: last.snapshot.engine.size - first.snapshot.engine.size
	},
	page: {
		count: last.snapshot.page.count - first.snapshot.page.count,
		size: last.snapshot.page.size - first.snapshot.page.size
	}
};
const signed = (value) => `${value >= 0 ? '+' : ''}${value}`;
const kb = (bytes) => `${signed(Math.round(bytes / 1024))} KB`;
const ok =
	objects.page.size <= 16 * 1024 &&
	growth.nodes <= 0 &&
	growth.listeners <= 0 &&
	missed.length === 0 &&
	samples.every((s) => s.home) &&
	errors.length === 0;

const rows = samples
	.map((s) => `| ${s.cycle} | ${s.heap.toFixed(2)} | ${s.nodes} | ${s.listeners} |`)
	.join('\n');
const markdown = `# Long session: examples/phone

${CYCLES} cycles after ${WARMUP} warm-up cycles: ${navigations.toLocaleString('en')} page changes driven by \`router:navigate\` messages, two frames apart (transitions cut short), and ${CYCLES} incoming \`messages:new\` (notifications). Each cycle opens Messages, a conversation, Messages, Bank, Settings, Home, another conversation and Home. Conversations are created and destroyed every time; Messages, Bank and Settings are kept alive.

Every step was checked to show its page (${first_cycle.map(([step, headings]) => `\`${step}\` ${headings.join(' + ') || 'home'}`).join(', ')}).

Counted after the page settled for 4 s and two forced garbage collections (Chrome DevTools Protocol \`Memory.getDOMCounters\`, \`Runtime.getHeapUsage\`).

| After cycle | JS heap (MB) | DOM nodes | JS event listeners |
| ----------- | ------------ | --------- | ------------------ |
${rows}

Heap snapshots of the first and the last sample, compared: objects of the page ${signed(objects.page.count)} (${kb(objects.page.size)}); what V8 compiled meanwhile (optimized functions, its internal tables) ${kb(objects.engine.size)}. The JS heap figure includes both.

From the first to the last sample: DOM nodes ${growth.nodes >= 0 ? '+' : ''}${growth.nodes}, listeners ${growth.listeners >= 0 ? '+' : ''}${growth.listeners}, JS heap ${growth.heap >= 0 ? '+' : ''}${growth.heap.toFixed(2)} MB. Page errors: ${errors.length}.

Production build, Chromium ${version} (headless, Playwright), ${os.cpus()[0].model.trim()}, ${os.type()} ${os.release()}, Node ${process.version}. ${seconds.toFixed(0)} s. Run it with \`pnpm bench:soak\`.
`;
fs.mkdirSync(path.join(here, 'results'), { recursive: true });
fs.writeFileSync(path.join(here, 'results', 'soak.md'), markdown);
fs.writeFileSync(
	path.join(here, 'results', 'soak.json'),
	JSON.stringify(
		{
			cycles: CYCLES,
			warmup: WARMUP,
			steps: STEPS,
			first_cycle,
			samples,
			objects,
			growth,
			errors,
			chromium: version
		},
		null,
		'\t'
	) + '\n'
);
console.log(markdown);
if (errors.length) console.error(errors.join('\n'));
if (!ok) process.exit(1);
