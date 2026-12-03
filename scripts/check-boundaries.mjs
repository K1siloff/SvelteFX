// Checks the dependency rules between the SvelteFX packages (docs/packages.md): what each package
// may import, that every package it imports is declared in its package.json, and that nothing
// declared is unused. Reads the sources: no build needed.
//
//   node scripts/check-boundaries.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Public Svelte modules the kit may use; `svelte/internal` and the compiler stay off limits. */
const SVELTE_PUBLIC =
	/^svelte(\/(action|animate|attachments|easing|elements|events|motion|reactivity|store|transition))?$/;
const NODE = /^node:/;

const RULES = [
	{
		dir: 'packages/fivem-bridge',
		why: 'no dependency: usable from any page, with or without Svelte',
		allowed: []
	},
	{
		dir: 'packages/kit',
		why: 'the bridge and the public Svelte API only',
		allowed: ['@sveltefx/fivem-bridge', SVELTE_PUBLIC]
	},
	{ dir: 'packages/vite-plugin', why: 'Vite and Node only', allowed: ['vite', NODE] },
	{ dir: 'packages/create', why: 'Node only', allowed: [NODE] }
];

/** Strips comments, so examples written in them are not taken for imports. */
function strip_comments(code) {
	return code
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1');
}

function imports_of(code) {
	const found = new Set();
	const text = strip_comments(code);
	const patterns = [
		/\bfrom\s+['"]([^'"]+)['"]/g,
		/\bimport\s+['"]([^'"]+)['"]/g,
		/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g
	];
	for (const pattern of patterns) {
		for (const match of text.matchAll(pattern)) found.add(match[1]);
	}
	return found;
}

function files(dir) {
	const out = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...files(full));
		else if (/\.(ts|js|mjs|svelte)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
			out.push(full);
		}
	}
	return out;
}

/** `svelte/store` → `svelte`, `@scope/name/sub` → `@scope/name`. */
function package_name(specifier) {
	const parts = specifier.split('/');
	return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

const matches = (specifier, rule) =>
	typeof rule === 'string' ? specifier === rule : rule.test(specifier);

const problems = [];

for (const rule of RULES) {
	const pkg = JSON.parse(fs.readFileSync(path.join(root, rule.dir, 'package.json'), 'utf8'));
	const declared = new Set([
		...Object.keys(pkg.dependencies ?? {}),
		...Object.keys(pkg.peerDependencies ?? {})
	]);
	const used = new Set();
	for (const file of files(path.join(root, rule.dir, 'src'))) {
		const relative = path.relative(root, file).split(path.sep).join('/');
		for (const specifier of imports_of(fs.readFileSync(file, 'utf8'))) {
			if (specifier.startsWith('.')) continue;
			if (!rule.allowed.some((allowed) => matches(specifier, allowed))) {
				problems.push(`${relative}: imports ${specifier} (${rule.dir}: ${rule.why})`);
				continue;
			}
			if (NODE.test(specifier)) continue;
			const name = package_name(specifier);
			used.add(name);
			if (!declared.has(name)) {
				problems.push(
					`${relative}: imports ${name}, missing from dependencies or peerDependencies`
				);
			}
		}
	}
	for (const name of declared) {
		if (!used.has(name))
			problems.push(`${rule.dir}/package.json: ${name} is declared but not imported`);
	}
	console.log(
		`${rule.dir.padEnd(24)} ${used.size ? [...used].sort().join(', ') : 'no dependency'}`
	);
}

// The forked core never depends on SvelteFX packages: they are built on top of it.
for (const file of files(path.join(root, 'packages/svelte/src'))) {
	if ([...imports_of(fs.readFileSync(file, 'utf8'))].some((s) => s.startsWith('@sveltefx/'))) {
		problems.push(`${path.relative(root, file)}: the core imports an @sveltefx package`);
	}
}

if (problems.length) {
	console.error(`\n${problems.join('\n')}\n\npackage boundary check failed (docs/packages.md)`);
	process.exit(1);
}
console.log('package boundaries ok');
