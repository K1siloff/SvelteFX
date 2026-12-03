#!/usr/bin/env node
// Lists the upstream Svelte commits that SvelteFX does not have yet, sorted by what they change
// for a FiveM NUI page: client runtime and compiler first, server rendering and hydration last
// (NUI pages are client-rendered). Run by .github/workflows/upstream-watch.yml every week, which
// keeps one issue up to date with the result; merging stays a manual step (scripts/upstream-sync.mjs).
//
//   node scripts/upstream-watch.mjs              report in the terminal
//   node scripts/upstream-watch.mjs --markdown   issue body on stdout

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UPSTREAM_URL = 'https://github.com/sveltejs/svelte.git';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const markdown = process.argv.includes('--markdown');

const git = (...args) =>
	execFileSync('git', args, {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	}).trim();

try {
	execFileSync('git', ['remote', 'get-url', 'upstream'], { cwd: root, stdio: 'ignore' });
} catch {
	git('remote', 'add', 'upstream', UPSTREAM_URL);
}
git('remote', 'set-url', '--push', 'upstream', 'DISABLED-read-only');
git('fetch', '--quiet', 'upstream', 'main');

const SEP = '\u001f';
const log = git(
	'log',
	'--no-merges',
	`--format=${SEP}%H${SEP}%s${SEP}%as`,
	'--name-only',
	'HEAD..upstream/main'
);

/** @type {Array<{ hash: string, subject: string, date: string, files: string[] }>} */
const commits = [];
for (const line of log.split('\n')) {
	if (line.startsWith(SEP)) {
		const [, hash, subject, date] = line.split(SEP);
		commits.push({ hash, subject, date, files: [] });
	} else if (line.trim() && commits.length) {
		commits.at(-1).files.push(line.trim());
	}
}

const GROUPS = [
	['Client runtime: runs in NUI', 'runtime'],
	['Compiler: changes the generated code', 'compiler'],
	['Other package code', 'package'],
	['Server rendering and hydration: not used by NUI pages', 'server'],
	['Releases, tests, docs, tooling', 'other']
];

function group(commit) {
	const src = commit.files.filter((f) => f.startsWith('packages/svelte/src/'));
	if (/^Version Packages/.test(commit.subject) || src.length === 0) return 'other';
	if (/\b(hydrat|ssr|server)/i.test(commit.subject)) return 'server';
	if (
		src.some((f) =>
			/src\/internal\/(client|shared)\/|src\/(reactivity|store|motion|transition|animate|attachments|events)\//.test(
				f
			)
		)
	) {
		return 'runtime';
	}
	if (src.some((f) => f.startsWith('packages/svelte/src/compiler/'))) return 'compiler';
	if (src.every((f) => /src\/internal\/server\/|src\/server\//.test(f))) return 'server';
	return 'package';
}

/** Upstream marks security fixes in the title (advisories link the fixing pull request). */
const SECURITY = /\b(security|xss|cve-|ghsa-|vulnerab|sanitiz|injection|prototype pollution)/i;
const kind = (subject) => /^(\w+)(\(.+\))?!?:/.exec(subject)?.[1] ?? '';
const base = git('merge-base', 'HEAD', 'upstream/main');
const version = JSON.parse(git('show', 'upstream/main:packages/svelte/package.json')).version;
const ours = JSON.parse(git('show', 'HEAD:packages/svelte/package.json')).version;

const lines = [];
const out = (text = '') => lines.push(text);
const link = (c) =>
	markdown
		? `[\`${c.hash.slice(0, 9)}\`](https://github.com/sveltejs/svelte/commit/${c.hash})`
		: c.hash.slice(0, 9);
const subject = (s) =>
	markdown ? s.replace(/\(#(\d+)\)$/, '([#$1](https://github.com/sveltejs/svelte/pull/$1))') : s;

if (commits.length === 0) {
	out(`SvelteFX is up to date with sveltejs/svelte main (svelte ${version}).`);
} else {
	const relevant = commits.filter((c) => ['runtime', 'compiler', 'package'].includes(group(c)));
	const security = commits.filter((c) => SECURITY.test(c.subject));
	out(
		markdown
			? `**${commits.length} upstream commits** are not in SvelteFX yet; **${relevant.length}** change code that NUI pages run or compile. Upstream main is svelte \`${version}\`, SvelteFX is based on \`${ours}\` (merge base \`${base.slice(0, 9)}\`).`
			: `${commits.length} upstream commits not in SvelteFX, ${relevant.length} relevant for NUI (upstream ${version}, SvelteFX ${ours})`
	);
	if (security.length) {
		out();
		out(
			`${markdown ? '**' : ''}${security.length} look like security fixes: merge them now, without waiting for the routine sync.${markdown ? '**' : ''}`
		);
	}
	for (const [title, key] of GROUPS) {
		const list = commits.filter((c) => group(c) === key);
		if (!list.length) continue;
		out();
		out(markdown ? `### ${title}` : `${title}:`);
		if (markdown) out();
		for (const c of list) {
			const label = SECURITY.test(c.subject)
				? 'security'
				: ['perf', 'feat'].includes(kind(c.subject))
					? kind(c.subject)
					: '';
			const tag = label ? (markdown ? ` **${label}**` : ` [${label}]`) : '';
			out(`${markdown ? '- ' : '  '}${link(c)} ${subject(c.subject)}${tag} (${c.date})`);
		}
	}
	out();
	out(
		markdown
			? 'To bring them in: `node scripts/upstream-sync.mjs --merge`, then `pnpm build && pnpm test` and `node scripts/compare-compiler.mjs` (see docs/upstream.md).'
			: 'merge: node scripts/upstream-sync.mjs --merge'
	);
}

console.log(lines.join('\n'));
