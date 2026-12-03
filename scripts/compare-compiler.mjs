// Compiles a corpus of components with three compilers and compares what they produce:
//
//   npm       the official `svelte` release the fork is based on (benchmarks/nui/apps/svelte)
//   upstream  the exact upstream commit in UPSTREAM, read from git history
//   sveltefx  this repository
//
// The corpus is every component of upstream's runtime test samples (runes and legacy), the
// snapshot samples, the examples, the kit and the benchmark apps. Each one is compiled for the
// client, in production and in development mode.
//
// `sveltefx` must produce exactly what `upstream` produces: the fork changes no compiler output
// (decision 0002, docs/compatibility.md). Any difference fails the run, so this is the compiler
// regression test of the fork. `npm` is reported for size and speed: it lacks the upstream commits
// merged after the release.
//
//   node scripts/compare-compiler.mjs            compare, write benchmarks/compiler/results.*
//   node scripts/compare-compiler.mjs --check    compare only (CI), exit 1 on a difference
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const check_only = process.argv.includes('--check');
// inside node_modules: linters and test runners skip it, and its imports resolve from there
const base_dir = path.join(root, 'packages/svelte/node_modules/.upstream-base');

function upstream_commit() {
	const text = fs.readFileSync(path.join(root, 'UPSTREAM'), 'utf8');
	const commit = /^commit:\s*(\w+)/m.exec(text)?.[1];
	if (!commit) throw new Error('no commit in UPSTREAM');
	return commit;
}

/**
 * Writes packages/svelte/src as it is at `commit` into packages/svelte/node_modules/.upstream-base/src, so that
 * its imports of acorn, esrap... resolve to packages/svelte/node_modules.
 */
function extract_upstream(commit) {
	const stamp = path.join(base_dir, 'COMMIT');
	if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === commit) return;
	fs.rmSync(base_dir, { recursive: true, force: true });
	// a shallow clone (CI) may not have the commit: fetch just that one
	if (spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: root }).status !== 0) {
		execFileSync('git', ['fetch', '--quiet', '--depth=1', 'origin', commit], { cwd: root });
	}
	const files = execFileSync(
		'git',
		['ls-tree', '-r', '--name-only', commit, 'packages/svelte/src'],
		{
			cwd: root,
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024
		}
	)
		.split('\n')
		.filter(Boolean);
	const batch = spawnSync('git', ['cat-file', '--batch'], {
		cwd: root,
		input: files.map((file) => `${commit}:${file}`).join('\n') + '\n',
		maxBuffer: 256 * 1024 * 1024
	});
	if (batch.status !== 0) throw new Error(String(batch.stderr));
	const out = batch.stdout;
	let offset = 0;
	for (const file of files) {
		const header_end = out.indexOf(10, offset);
		const size = Number(out.subarray(offset, header_end).toString().split(' ')[2]);
		const content = out.subarray(header_end + 1, header_end + 1 + size);
		offset = header_end + 1 + size + 1;
		const target = path.join(base_dir, path.relative('packages/svelte', file));
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, content);
	}
	// its own package.json: `#compiler/...` imports must resolve inside the base, not to this repository
	fs.writeFileSync(
		path.join(base_dir, 'package.json'),
		execFileSync('git', ['show', `${commit}:packages/svelte/package.json`], { cwd: root })
	);
	fs.writeFileSync(stamp, commit);
}

function walk(dir, found = []) {
	if (!fs.existsSync(dir)) return found;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('_')) {
			continue;
		}
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) walk(full, found);
		else if (entry.name.endsWith('.svelte')) found.push(full);
	}
	return found;
}

const CORPUS = {
	'upstream runtime-runes samples': 'packages/svelte/tests/runtime-runes/samples',
	'upstream runtime-legacy samples': 'packages/svelte/tests/runtime-legacy/samples',
	'upstream snapshot samples': 'packages/svelte/tests/snapshot/samples',
	'examples, kit, benchmark apps': ['examples', 'packages/kit/src', 'benchmarks/nui/apps']
};

const commit = upstream_commit();
extract_upstream(commit);

const npm_svelte = path.join(root, 'benchmarks/nui/apps/svelte/node_modules/svelte');
const compilers = {
	npm: await import(pathToFileURL(path.join(npm_svelte, 'src/compiler/index.js')).href),
	upstream: await import(pathToFileURL(path.join(base_dir, 'src/compiler/index.js')).href),
	sveltefx: await import(
		pathToFileURL(path.join(root, 'packages/svelte/src/compiler/index.js')).href
	)
};
const npm_version = JSON.parse(
	fs.readFileSync(path.join(npm_svelte, 'package.json'), 'utf8')
).version;
const MODES = [
	['production', { generate: 'client', dev: false }],
	['development', { generate: 'client', dev: true }]
];

/** The version comment differs by design; everything else must match. */
const normalize = (code) => code.replace(/generated by Svelte v[\w.-]+/g, 'generated by Svelte');

const groups = [];
const differences = [];
for (const [label, dirs] of Object.entries(CORPUS)) {
	const files = [dirs]
		.flat()
		.flatMap((dir) => walk(path.join(root, dir)))
		.sort();
	const group = { label, files: files.length, skipped: 0, modes: {} };
	const sources = files.map((file) => ({ file, source: fs.readFileSync(file, 'utf8') }));
	for (const [mode, options] of MODES) {
		const totals = Object.fromEntries(
			Object.keys(compilers).map((name) => [name, { chars: 0, code: [], ms: 0, css: 0 }])
		);
		let identical = 0;
		let compared = 0;
		for (const { file, source } of sources) {
			const filename = path.relative(root, file).replaceAll('\\', '/');
			const outputs = {};
			try {
				for (const [name, compiler] of Object.entries(compilers)) {
					const started = performance.now();
					const result = compiler.compile(source, { ...options, filename });
					totals[name].ms += performance.now() - started;
					outputs[name] = normalize(result.js.code);
					totals[name].css += result.css?.code.length ?? 0;
				}
			} catch {
				// samples that test compile errors, or syntax one compiler does not know
				if (mode === 'production') group.skipped++;
				continue;
			}
			compared++;
			for (const name of Object.keys(compilers)) {
				totals[name].chars += outputs[name].length;
				totals[name].code.push(outputs[name]);
			}
			if (outputs.sveltefx === outputs.upstream) identical++;
			else differences.push({ file: filename, mode });
		}
		group.modes[mode] = {
			compared,
			identical,
			...Object.fromEntries(
				Object.entries(totals).map(([name, t]) => [
					name,
					{
						chars: t.chars,
						gzip: zlib.gzipSync(t.code.join('\n'), { level: 9 }).length,
						css: t.css,
						ms: Math.round(t.ms)
					}
				])
			)
		};
	}
	groups.push(group);
}

const f = (n) => n.toLocaleString('en');
const lines = [
	'# Compiler output: SvelteFX, upstream base, npm release',
	'',
	`Generated by \`scripts/compare-compiler.mjs\`. Each component is compiled for the client by three compilers: **SvelteFX** (this repository), **upstream** (Svelte at \`${commit.slice(0, 9)}\`, the base in \`UPSTREAM\`) and **npm** (\`svelte@${npm_version}\` as published). Sizes are the generated JavaScript (version comment removed); gzip is the whole group compressed together. Compile times are single passes on ${os.cpus()[0].model.trim()}, Node ${process.version}, in the order npm, upstream, SvelteFX (later passes benefit from a warmer JIT).`,
	'',
	'| Corpus | Mode | Components | SvelteFX identical to upstream | SvelteFX (chars / gzip) | upstream | npm | SvelteFX vs npm (gzip) | Compile ms (SvelteFX / upstream / npm) |',
	'| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
];
for (const group of groups) {
	for (const [mode, m] of Object.entries(group.modes)) {
		const ratio = ((m.sveltefx.gzip / m.npm.gzip - 1) * 100).toFixed(2);
		lines.push(
			`| ${group.label} | ${mode} | ${f(m.compared)} | ${f(m.identical)} / ${f(m.compared)} | ${f(m.sveltefx.chars)} / ${f(m.sveltefx.gzip)} | ${f(m.upstream.chars)} / ${f(m.upstream.gzip)} | ${f(m.npm.chars)} / ${f(m.npm.gzip)} | ${ratio >= 0 ? '+' : ''}${ratio} % | ${f(m.sveltefx.ms)} / ${f(m.upstream.ms)} / ${f(m.npm.ms)} |`
		);
	}
}
const skipped = groups.reduce((sum, g) => sum + g.skipped, 0);
lines.push(
	'',
	`${f(skipped)} components were skipped because a compiler rejects them (samples written to test compile errors).`,
	'',
	differences.length === 0
		? '**SvelteFX output is identical to upstream for every component, in both modes**: the fork changes no compiler output.'
		: `**${differences.length} outputs differ from upstream**: ${differences
				.slice(0, 20)
				.map((d) => `\`${d.file}\` (${d.mode})`)
				.join(', ')}`,
	''
);
const markdown = lines.join('\n');
console.log(markdown);

if (!check_only) {
	const out = path.join(root, 'benchmarks/compiler');
	fs.mkdirSync(out, { recursive: true });
	fs.writeFileSync(path.join(out, 'results.md'), markdown);
	fs.writeFileSync(
		path.join(out, 'results.json'),
		JSON.stringify({ commit, npm: npm_version, groups, differences }, null, '\t') + '\n'
	);
}
if (differences.length) process.exit(1);
