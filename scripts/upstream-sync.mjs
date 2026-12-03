#!/usr/bin/env node
// Brings upstream Svelte changes into SvelteFX on a dedicated branch.
//
//   node scripts/upstream-sync.mjs            report how far behind upstream we are
//   node scripts/upstream-sync.mjs --merge    create upstream-sync/<date> and merge upstream/main
//
// Nothing is pushed: review the merge, run `pnpm build && pnpm test`, then open a pull request.
// The process is described in docs/upstream.md.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UPSTREAM_URL = 'https://github.com/sveltejs/svelte.git';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const merge = process.argv.includes('--merge');

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const try_git = (...args) => {
	try {
		return git(...args);
	} catch {
		return null;
	}
};

if (try_git('remote', 'get-url', 'upstream') === null) {
	git('remote', 'add', 'upstream', UPSTREAM_URL);
	console.log(`added remote upstream -> ${UPSTREAM_URL}`);
}
// SvelteFX never pushes to Svelte.
git('remote', 'set-url', '--push', 'upstream', 'DISABLED-read-only');

git('fetch', '--quiet', 'upstream', 'main');

const base = git('merge-base', 'HEAD', 'upstream/main');
const behind = Number(git('rev-list', '--count', 'HEAD..upstream/main'));
console.log(
	`merge base with upstream: ${base.slice(0, 9)} (${git('log', '-1', '--format=%s', base)})`
);
console.log(`upstream commits not in this branch: ${behind}`);

if (behind > 0) {
	console.log(git('log', '--oneline', '--no-decorate', '-n', '20', 'HEAD..upstream/main'));
	if (behind > 20) console.log(`... and ${behind - 20} more`);
}

if (!merge) process.exit(0);
if (behind === 0) {
	console.log('already up to date');
	process.exit(0);
}
if (git('status', '--porcelain') !== '') {
	console.error('working tree is not clean: commit or stash first');
	process.exit(1);
}

const date = new Date().toISOString().slice(0, 10);
const branch = `upstream-sync/${date}`;
const target = git('rev-parse', '--short', 'upstream/main');
git('checkout', '-b', branch);

const result = try_git(
	'merge',
	'--no-ff',
	'--no-edit',
	'-m',
	`upstream: merge sveltejs/svelte@${target}`,
	'upstream/main'
);
if (result === null) {
	console.error(`merge conflicts on ${branch}: resolve them, then commit. See docs/upstream.md.`);
	process.exit(1);
}

// Record the new base so releases can name the upstream commit they are built on.
const record = path.join(root, 'UPSTREAM');
const version = JSON.parse(git('show', 'upstream/main:packages/svelte/package.json')).version;
fs.writeFileSync(
	record,
	fs
		.readFileSync(record, 'utf8')
		.replace(/^commit: .*$/m, `commit: ${git('rev-parse', 'upstream/main')}`)
		.replace(/^package-version: .*$/m, `package-version: ${version}`)
);
git('commit', '--quiet', '-am', `upstream: record base sveltejs/svelte@${target}`);
console.log(`merged into ${branch}. Next: pnpm install && pnpm build && pnpm test`);
