// Cost of the SvelteFX bridge itself, on both sides of SendNUIMessage.
//
//   pnpm bench:overhead          (after pnpm build)
//
// Page (Chromium, Playwright): time per message from the `message` event to the handler, through
// the bridge and through a plain `message` listener, and time per NUI callback round trip with
// bridge.call and with plain fetch. Messages are dispatched synchronously on an EventTarget, so
// the browser's own delivery (structured clone, task) is left out: it is the same for both and is
// measured on its own, to show what share the bridge adds.
// Lua (Lua 5.5 through lupa): time per message of SvelteFX.send / SvelteFX.queue against a direct
// SendNUIMessage, with SendNUIMessage itself replaced by an empty function, and the JSON bytes and
// SendNUIMessage calls per tick. FiveM's own cost per SendNUIMessage (encoding, IPC to the browser
// process) cannot be measured outside the game; batching divides the number of those calls.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const BRIDGE = path.join(root, 'packages/fivem-bridge/dist/index.js');
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 15);

if (!fs.existsSync(BRIDGE)) {
	console.error('build the packages first: pnpm build');
	process.exit(1);
}

// ---------------------------------------------------------------- page bundle

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sveltefx-overhead-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
fs.writeFileSync(
	path.join(temp, 'index.html'),
	'<!doctype html><html><body><script type="module" src="./entry.js"></script></body></html>'
);
fs.writeFileSync(
	path.join(temp, 'entry.js'),
	`import { createBridge } from ${JSON.stringify(BRIDGE)};\nwindow.SFX = { createBridge };\n`
);
await build({
	root: temp,
	configFile: false,
	logLevel: 'error',
	build: { outDir: path.join(temp, 'dist'), minify: 'esbuild', target: 'es2022' }
});

function serve(dir) {
	const types = { '.html': 'text/html', '.js': 'text/javascript' };
	const server = http.createServer((req, res) => {
		const url = new URL(req.url, 'http://x').pathname;
		const file = path.join(dir, url === '/' ? 'index.html' : url);
		if (!file.startsWith(dir) || !fs.existsSync(file)) return res.writeHead(404).end();
		res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'text/plain' });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---------------------------------------------------------------- in-page measures

/** Runs in the page: median nanoseconds per message or per call, for each variant. */
async function measure_page({ rounds }) {
	const { createBridge } = window.SFX;
	const N = 20000;
	const FIELDS = 8;
	const median = (values) => {
		const sorted = [...values].sort((a, b) => a - b);
		return sorted[Math.floor(sorted.length / 2)];
	};
	const sink = { value: 0 };

	/** Dispatches pre-built events on `target`; returns nanoseconds per handled message. */
	function time_events(events, target, handled, after = () => {}) {
		const start = performance.now();
		for (const event of events) target.dispatchEvent(event);
		after();
		const ms = performance.now() - start;
		return (ms * 1e6) / handled;
	}

	// SvelteFX messages carry a sequence number per name (the bridge drops stale ones), so each
	// round gets its own events with increasing numbers.
	let seq = 0;
	const sfx_events = () =>
		Array.from(
			{ length: N },
			(_, i) =>
				new MessageEvent('message', {
					data: { __sfx: 1, action: 'hud:speed', data: i, seq: ++seq }
				})
		);
	const plain_events = () =>
		Array.from(
			{ length: N },
			(_, i) => new MessageEvent('message', { data: { action: 'hud:speed', data: i } })
		);
	const batch_events = () =>
		Array.from(
			{ length: N / FIELDS },
			(_, i) =>
				new MessageEvent('message', {
					data: {
						__sfx: 1,
						batch: Array.from({ length: FIELDS }, (_, f) => ({
							action: `hud:f${f}`,
							data: i,
							seq: i + 1
						}))
					}
				})
		);
	const plain_field_events = () =>
		Array.from(
			{ length: N },
			(_, i) =>
				new MessageEvent('message', {
					data: { action: `hud:f${i % FIELDS}`, data: Math.floor(i / FIELDS) }
				})
		);

	function raw(fields) {
		const target = new EventTarget();
		const names = new Set(fields);
		target.addEventListener('message', (event) => {
			const message = event.data;
			if (message && names.has(message.action)) sink.value = message.data;
		});
		return target;
	}

	function bridged(options, setup) {
		const target = new EventTarget();
		const bridge = createBridge({
			target,
			useMocks: false,
			fetch: () => Promise.reject(),
			...options
		});
		const after = setup(bridge) ?? (() => {});
		return { target, bridge, after };
	}

	const variants = {
		'plain listener': () => {
			const target = raw(['hud:speed']);
			return () => time_events(plain_events(), target, N);
		},
		'bridge.on': () => {
			const { target } = bridged({}, (b) => void b.on('hud:speed', (v) => (sink.value = v)));
			return () => time_events(sfx_events(), target, N);
		},
		'bridge.on, plain messages': () => {
			const { target } = bridged({}, (b) => void b.on('hud:speed', (v) => (sink.value = v)));
			return () => time_events(plain_events(), target, N);
		},
		'bridge.on with a validator': () => {
			const { target } = bridged(
				{ validators: { events: { 'hud:speed': (v) => typeof v === 'number' } } },
				(b) => void b.on('hud:speed', (v) => (sink.value = v))
			);
			return () => time_events(sfx_events(), target, N);
		},
		"bridge.on, coalesce: 'frame' (with its flush)": () => {
			const { target, bridge } = bridged(
				{},
				(b) => void b.on('hud:speed', (v) => (sink.value = v), { coalesce: 'frame' })
			);
			return () => time_events(sfx_events(), target, N, () => bridge.flush());
		},
		'bridge.store (with its flush)': () => {
			let store;
			const { target } = bridged({}, (b) => {
				store = b.store('hud:speed', 0);
				store.subscribe((v) => (sink.value = v));
			});
			return () => time_events(sfx_events(), target, N, () => store.flush());
		},
		'8 fields: plain listener, 8 messages per tick': () => {
			const target = raw(Array.from({ length: FIELDS }, (_, f) => `hud:f${f}`));
			return () => time_events(plain_field_events(), target, N);
		},
		'8 fields: bridge.on, 1 batch per tick': () => {
			const { target } = bridged({}, (b) => {
				for (let f = 0; f < FIELDS; f++) b.on(`hud:f${f}`, (v) => (sink.value = v));
			});
			let round = 0;
			return () => {
				// sequence numbers restart per bridge: offset them for each round
				const events = batch_events().map((event, i) => {
					const data = event.data;
					return new MessageEvent('message', {
						data: { ...data, batch: data.batch.map((m) => ({ ...m, seq: round * N + i + 1 })) }
					});
				});
				round++;
				return time_events(events, target, N);
			};
		}
	};

	const messages = {};
	for (const [name, make] of Object.entries(variants)) {
		const run = make();
		run(); // warm up
		const samples = [];
		for (let r = 0; r < rounds; r++) samples.push(run());
		messages[name] = median(samples);
	}

	// Browser delivery alone: window.postMessage to a plain listener, until the last one arrives.
	const delivery = [];
	for (let r = 0; r < Math.min(rounds, 7); r++) {
		const count = 5000;
		let received = 0;
		const done = new Promise((resolve) => {
			const listener = (event) => {
				if (event.data?.action !== 'hud:speed') return;
				if (++received === count) {
					window.removeEventListener('message', listener);
					resolve();
				}
			};
			window.addEventListener('message', listener);
		});
		const start = performance.now();
		for (let i = 0; i < count; i++) window.postMessage({ action: 'hud:speed', data: i }, '*');
		await done;
		delivery.push(((performance.now() - start) * 1e6) / count);
	}

	// NUI callbacks: a fetch that answers at once, so only the JavaScript around it is timed.
	const CALLS = 2000;
	const answer = () => Promise.resolve(new Response('{"__sfx":1,"ok":true,"data":1}'));
	const plain_answer = () => Promise.resolve(new Response('{"value":1}'));
	const calls = {};
	const call_variants = {
		'plain fetch + JSON': async () => {
			for (let i = 0; i < CALLS; i++) {
				const response = await plain_answer('https://demo/cb', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json; charset=UTF-8' },
					body: JSON.stringify({ i })
				});
				sink.value = (await response.json()).value;
			}
		},
		'bridge.call (timeout 10 s)': async () => {
			const bridge = createBridge({
				target: new EventTarget(),
				useMocks: false,
				resource: 'demo',
				fetch: answer
			});
			for (let i = 0; i < CALLS; i++) sink.value = await bridge.call('cb', { i });
			bridge.dispose();
		},
		'bridge.call (no timeout)': async () => {
			const bridge = createBridge({
				target: new EventTarget(),
				useMocks: false,
				resource: 'demo',
				fetch: answer,
				timeout: 0
			});
			for (let i = 0; i < CALLS; i++) sink.value = await bridge.call('cb', { i });
			bridge.dispose();
		}
	};
	for (const [name, run] of Object.entries(call_variants)) {
		await run();
		const samples = [];
		for (let r = 0; r < Math.min(rounds, 9); r++) {
			const start = performance.now();
			await run();
			samples.push(((performance.now() - start) * 1e6) / CALLS);
		}
		calls[name] = median(samples);
	}

	return { messages, delivery: median(delivery), calls, sink: sink.value };
}

const server = await serve(path.join(temp, 'dist'));
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.SFX);
const page_results = await page.evaluate(measure_page, { rounds: ROUNDS });
const chromium_version = browser.version();
await browser.close();
server.close();

// ---------------------------------------------------------------- Lua side

const lua_results = JSON.parse(
	execFileSync('python', [path.join(here, 'overhead_lua.py')], { encoding: 'utf8' })
);

// ---------------------------------------------------------------- report

const ns = (value) =>
	value >= 1000 ? `${(value / 1000).toFixed(2)} µs` : `${value.toFixed(0)} ns`;
const signed = (value) => (value < 0 ? `−${ns(-value)}` : `+${ns(value)}`);
const base = page_results.messages['plain listener'];
const lines = [
	'# SvelteFX bridge overhead',
	'',
	`Generated by \`benchmarks/nui/overhead.mjs\` on ${new Date().toISOString().slice(0, 10)}. ${os.cpus()[0].model.trim()}, Chromium ${chromium_version} (headless), ${lua_results.version} (lupa). Medians of ${ROUNDS} rounds.`,
	'',
	'## Page: from the `message` event to the handler',
	'',
	'| Path | Per message | Compared with a plain listener |',
	'| --- | ---: | ---: |'
];
for (const [name, value] of Object.entries(page_results.messages)) {
	const plain8 = page_results.messages['8 fields: plain listener, 8 messages per tick'];
	const reference = name.startsWith('8 fields') ? plain8 : base;
	lines.push(
		`| ${name} | ${ns(value)} | ${name === 'plain listener' || name.startsWith('8 fields: plain') ? '' : signed(value - reference)} |`
	);
}
lines.push(
	'',
	`For scale: the browser alone takes **${ns(page_results.delivery)}** per message to deliver a \`window.postMessage\` to a plain listener (structured clone and one task each), before any of the above runs. In FiveM, \`SendNUIMessage\` adds the trip from the game process to the browser process.`,
	'',
	'## Page: NUI callback round trip (fetch answering at once)',
	'',
	'| Path | Per call |',
	'| --- | ---: |'
);
for (const [name, value] of Object.entries(page_results.calls))
	lines.push(`| ${name} | ${ns(value)} |`);
lines.push(
	'',
	'## Lua: per message, SendNUIMessage replaced by an empty function',
	'',
	'| Path | Per message | SendNUIMessage calls for 8 fields |',
	'| --- | ---: | ---: |'
);
for (const row of lua_results.rows) {
	lines.push(`| ${row.name} | ${ns(row.ns)} | ${row.calls_per_tick} |`);
}
lines.push(
	'',
	`JSON sent per tick for 8 HUD fields: ${lua_results.bytes.plain} bytes in 8 messages with a direct SendNUIMessage per field, ${lua_results.bytes.send} bytes in 8 messages with SvelteFX.send (envelope and sequence number), ${lua_results.bytes.batch} bytes in **1 message** with SvelteFX.queue.`,
	''
);

const results = path.join(here, 'results');
fs.writeFileSync(path.join(results, 'overhead.md'), lines.join('\n'));
fs.writeFileSync(
	path.join(results, 'overhead.json'),
	JSON.stringify(
		{ chromium: chromium_version, rounds: ROUNDS, page: page_results, lua: lua_results },
		null,
		'\t'
	) + '\n'
);
console.log(lines.join('\n'));
