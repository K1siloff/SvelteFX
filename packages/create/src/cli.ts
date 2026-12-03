#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parse_args, USAGE } from './args.js';
import { create, TEMPLATE_INFO, TEMPLATES, type Source, type Template } from './create.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const package_root = path.dirname(here);
const templates = path.join(package_root, 'templates');

/** The SvelteFX clone this CLI runs from, if it runs from `packages/create/dist` of one. */
function enclosing_clone(): string | null {
	const repo = path.resolve(package_root, '..', '..');
	const svelte = path.join(repo, 'packages', 'svelte', 'package.json');
	return fs.existsSync(svelte) && fs.existsSync(path.join(repo, 'packages', 'kit', 'package.json'))
		? repo
		: null;
}

async function ask(args: { target?: string; template?: Template }) {
	const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
	try {
		const target = (await prompt.question('Resource folder (my-resource): ')).trim();
		args.target = target || 'my-resource';
		if (!args.template) {
			TEMPLATES.forEach((name, i) => {
				console.log(`  ${i + 1}. ${name.padEnd(8)} ${TEMPLATE_INFO[name].description}`);
			});
			const answer = (await prompt.question('Template (1): ')).trim();
			const index = answer === '' ? 0 : Number(answer) - 1;
			const template = TEMPLATES[index] ?? TEMPLATES.find((name) => name === answer);
			if (!template) throw new Error(`unknown template "${answer}"`);
			args.template = template;
		}
	} finally {
		prompt.close();
	}
}

async function main() {
	const args = parse_args(process.argv.slice(2));
	if (args.help) {
		console.log(USAGE);
		return;
	}
	if (args.target === undefined) {
		if (!process.stdin.isTTY) {
			console.error(USAGE);
			process.exitCode = 1;
			return;
		}
		await ask(args);
	}

	const clone =
		args.local !== undefined ? path.resolve(args.local) : args.npm ? null : enclosing_clone();
	let source: Source;
	if (clone) {
		source = { kind: 'local', repo: clone };
	} else {
		const versions = JSON.parse(fs.readFileSync(path.join(templates, 'versions.json'), 'utf8'));
		source = { kind: 'npm', versions };
	}

	const template = args.template ?? 'minimal';
	const result = create({
		templates,
		template,
		target: args.target!,
		name: args.name,
		source
	});

	if (
		source.kind === 'local' &&
		!fs.existsSync(path.join(source.repo, 'packages', 'kit', 'dist'))
	) {
		console.warn(`\nwarning: ${source.repo} is not built yet: run pnpm build there first`);
	}
	const relative = path.relative(process.cwd(), result.target) || '.';
	console.log(`
Created ${result.name} (${template} template, ${result.files.length} files) in ${relative}
SvelteFX packages: ${source.kind === 'local' ? `linked from ${source.repo}` : 'published on npm'}

Next:
  cd ${path.join(relative, 'web')}
  pnpm install
  pnpm dev      # in a browser, with the mocks of src/bridge.ts
  pnpm build    # dist/ and lua/ for the game

Then put the folder in your server's resources, ensure ${result.name} and ${TEMPLATE_INFO[template].open}.`);
}

main().catch((error: unknown) => {
	console.error(`create-sveltefx: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
});
