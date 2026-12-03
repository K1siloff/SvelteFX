// Where the bytes of a SvelteFX page come from, measured on the example resources.
//
// 1. Each example is built for production with source maps. Every byte of the minified JavaScript
//    is attributed to the source it was generated from: the Svelte runtime, @sveltefx/kit,
//    @sveltefx/fivem-bridge, the page's own components and modules, or other dependencies.
// 2. The page's components are compiled alone (client, production) and their output is split by
//    what it is made of: HTML templates, runtime helper calls, imports, the rest of the code.
//
//   node scripts/analyze-output.mjs   writes benchmarks/output-size/results.md and results.json
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(path.join(root, 'packages/svelte/package.json'));
const { SourceMapConsumer } = require('source-map');
const { compile } = await import(
	pathToFileURL(path.join(root, 'packages/svelte/src/compiler/index.js')).href
);

const EXAMPLES = ['minimal', 'hud', 'kit', 'phone'];
const GROUPS = ['Svelte runtime', '@sveltefx/kit', '@sveltefx/fivem-bridge', 'page code', 'other'];
const gzip = (text) => zlib.gzipSync(text, { level: 9 }).length;

/** @param {string} source normalised path of an original source */
function group(source) {
	if (/packages\/svelte\/src\/|node_modules\/svelte\//.test(source)) return 'Svelte runtime';
	if (/packages\/kit\/|@sveltefx\/kit/.test(source)) return '@sveltefx/kit';
	if (/packages\/fivem-bridge\/|@sveltefx\/fivem-bridge/.test(source))
		return '@sveltefx/fivem-bridge';
	if (/examples\/[^/]+\/web\/src\//.test(source)) return 'page code';
	return 'other';
}

async function attribute(code, map) {
	const consumer = await new SourceMapConsumer(map);
	const lines = code.split('\n');
	const bytes = Object.fromEntries(GROUPS.map((g) => [g, 0]));
	const text = Object.fromEntries(GROUPS.map((g) => [g, []]));
	const mappings = [];
	consumer.eachMapping((m) => mappings.push(m));
	mappings.sort(
		(a, b) => a.generatedLine - b.generatedLine || a.generatedColumn - b.generatedColumn
	);
	let attributed = 0;
	for (let i = 0; i < mappings.length; i++) {
		const m = mappings[i];
		const next = mappings[i + 1];
		const line = lines[m.generatedLine - 1] ?? '';
		const end = next && next.generatedLine === m.generatedLine ? next.generatedColumn : line.length;
		const piece = line.slice(m.generatedColumn, end);
		const g = m.source ? group(m.source.replaceAll('\\', '/')) : 'other';
		bytes[g] += piece.length;
		text[g].push(piece);
		attributed += piece.length;
	}
	if (consumer.destroy) consumer.destroy();
	return {
		total: code.length,
		unmapped: code.length - attributed,
		groups: Object.fromEntries(
			GROUPS.map((g) => [g, { bytes: bytes[g], gzip: gzip(text[g].join('')) }])
		)
	};
}

function walk(dir, found = []) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) walk(full, found);
		else if (entry.name.endsWith('.svelte')) found.push(full);
	}
	return found;
}

/** Splits compiled component code into what it is made of. */
function composition(code) {
	const parts = { templates: 0, helpers: 0, imports: 0, other: 0 };
	let rest = code;
	const take = (pattern, key) => {
		rest = rest.replace(pattern, (match) => {
			parts[key] += match.length;
			return '';
		});
	};
	take(/^import [^\n]*\n/gm, 'imports');
	// `$.from_html(`...`)`, `$.from_svg(...)`: the static HTML cloned per instance
	take(/\$\.from_(?:html|svg|mathml)\(`(?:[^`\\]|\\.)*`(?:,\s*\d+)?\)/g, 'templates');
	// `$.name` references to runtime helpers (`$.get`, `$.set_text`, `$.template_effect`...)
	take(/\$\.[a-z_]+/g, 'helpers');
	parts.other = rest.length;
	return parts;
}

const results = [];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sveltefx-output-'));
for (const name of EXAMPLES) {
	const web = path.join(root, 'examples', name, 'web');
	const { build } = await import(
		pathToFileURL(createRequire(path.join(web, 'package.json')).resolve('vite')).href
	);
	const out_dir = path.join(tmp, name);
	await build({
		root: web,
		logLevel: 'silent',
		build: { outDir: out_dir, emptyOutDir: true, sourcemap: true }
	});
	const assets = path.join(out_dir, 'assets');
	const entry = { name, bundle: null, css: 0, components: null };
	for (const file of fs.readdirSync(assets)) {
		const full = path.join(assets, file);
		if (file.endsWith('.js')) {
			const code = fs.readFileSync(full, 'utf8');
			const map = JSON.parse(fs.readFileSync(`${full}.map`, 'utf8'));
			map.sources = map.sources.map((s) => path.resolve(assets, s).replaceAll('\\', '/'));
			const a = await attribute(code, map);
			entry.bundle = entry.bundle ? merge(entry.bundle, a) : a;
			entry.bundle.gzip = (entry.bundle.gzip ?? 0) + gzip(code);
		} else if (file.endsWith('.css')) {
			entry.css += fs.statSync(full).size;
		}
	}
	const files = walk(path.join(web, 'src'));
	const totals = {
		files: files.length,
		chars: 0,
		templates: 0,
		helpers: 0,
		imports: 0,
		other: 0
	};
	for (const file of files) {
		const { js } = compile(fs.readFileSync(file, 'utf8'), {
			filename: path.relative(root, file),
			generate: 'client',
			dev: false
		});
		const code = js.code.replace(/^\/\/ generated by[^\n]*\n/, '');
		totals.chars += code.length;
		for (const [k, v] of Object.entries(composition(code))) totals[k] += v;
	}
	entry.components = totals;
	results.push(entry);
}
fs.rmSync(tmp, { recursive: true, force: true });

function merge(a, b) {
	const groups = {};
	for (const g of GROUPS) {
		groups[g] = {
			bytes: a.groups[g].bytes + b.groups[g].bytes,
			gzip: a.groups[g].gzip + b.groups[g].gzip
		};
	}
	return {
		total: a.total + b.total,
		unmapped: a.unmapped + b.unmapped,
		groups,
		gzip: a.gzip
	};
}

const f = (n) => n.toLocaleString('en');
const pct = (n, d) => `${((n / d) * 100).toFixed(0)} %`;
const lines = [
	'# Where the bytes of a SvelteFX page come from',
	'',
	'Generated by `scripts/analyze-output.mjs`: each example built for production (Vite, minified), every byte of its JavaScript attributed through the source map to the source it comes from. Gzip per group compresses that group alone (the whole file compresses better than the sum).',
	'',
	`| Example | JS (min) | JS (gzip) | ${GROUPS.join(' | ')} | CSS |`,
	`| --- | ---: | ---: | ${GROUPS.map(() => '---:').join(' | ')} | ---: |`
];
for (const r of results) {
	const b = r.bundle;
	lines.push(
		`| ${r.name} | ${f(b.total)} | ${f(b.gzip)} | ${GROUPS.map((g) => `${f(b.groups[g].bytes)} (${pct(b.groups[g].bytes, b.total)})`).join(' | ')} | ${f(r.css)} |`
	);
}
lines.push(
	'',
	'Bytes without a source (the bundler’s own glue, separators) are counted in no group.',
	'',
	'## Compiled components',
	'',
	'The page’s own `.svelte` files compiled alone for the client in production mode (not minified), split by what the code is made of.',
	'',
	'| Example | Components | Output (chars) | HTML templates | `$.` helper references | Imports | Other code |',
	'| --- | ---: | ---: | ---: | ---: | ---: | ---: |'
);
for (const r of results) {
	const c = r.components;
	lines.push(
		`| ${r.name} | ${c.files} | ${f(c.chars)} | ${f(c.templates)} (${pct(c.templates, c.chars)}) | ${f(c.helpers)} (${pct(c.helpers, c.chars)}) | ${f(c.imports)} (${pct(c.imports, c.chars)}) | ${f(c.other)} (${pct(c.other, c.chars)}) |`
	);
}
lines.push('');
const markdown = lines.join('\n');
console.log(markdown);
const out = path.join(root, 'benchmarks/output-size');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'results.md'), markdown);
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, '\t') + '\n');
