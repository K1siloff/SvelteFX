import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse_args } from '../src/args.js';
import { create, local_packages, resolve_dependencies, validate_name } from '../src/create.js';

const repo = path.resolve(import.meta.dirname, '..', '..', '..');
const examples = path.join(repo, 'examples');
const VERSIONS = {
	svelte: '5.60.0-fx.1',
	'@sveltefx/fivem-bridge': '0.1.0',
	'@sveltefx/kit': '0.1.0',
	'@sveltefx/vite': '0.1.0'
};

const temps: string[] = [];
function temp() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sveltefx-create-'));
	temps.push(dir);
	return dir;
}
afterEach(() => {
	for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const read = (file: string) => fs.readFileSync(file, 'utf8');

describe('create', () => {
	it('copies the template without generated folders and renames the resource', () => {
		const target = path.join(temp(), 'my-hud');
		const result = create({
			templates: examples,
			template: 'minimal',
			target,
			source: { kind: 'npm', versions: VERSIONS }
		});

		expect(result.name).toBe('my-hud');
		expect(result.files).toContain('fxmanifest.lua');
		expect(result.files).toContain('client.lua');
		expect(result.files).toContain('web/src/App.svelte');
		expect(result.files).toContain('web/scripts/copy-lua.mjs');
		expect(result.files.some((file) => /(^|\/)(node_modules|dist|lua)\//.test(file))).toBe(false);
		for (const file of result.files) expect(fs.existsSync(path.join(target, file))).toBe(true);

		expect(read(path.join(target, 'fxmanifest.lua'))).toMatch(/^name "my-hud"$/m);
		expect(read(path.join(target, 'web/index.html'))).toContain('<title>my-hud</title>');
		expect(read(path.join(target, 'README.md'))).toContain('ensure my-hud');
		expect(read(path.join(target, '.gitignore'))).toContain('node_modules/');
		// the Lua and the page are the example's, unchanged
		expect(read(path.join(target, 'client.lua'))).toBe(
			read(path.join(examples, 'minimal/client.lua'))
		);
	});

	it('depends on the published packages, the core through an alias', () => {
		const target = path.join(temp(), 'shop');
		create({
			templates: examples,
			template: 'kit',
			target,
			name: 'my-shop',
			source: { kind: 'npm', versions: VERSIONS }
		});
		const pkg = JSON.parse(read(path.join(target, 'web/package.json')));
		expect(pkg.name).toBe('my-shop');
		expect(pkg.devDependencies.svelte).toBe('npm:@sveltefx/svelte@^5.60.0-fx.1');
		expect(pkg.devDependencies['@sveltefx/kit']).toBe('^0.1.0');
		expect(pkg.devDependencies['@sveltefx/fivem-bridge']).toBe('^0.1.0');
		expect(pkg.devDependencies['@sveltefx/vite']).toBe('^0.1.0');
		expect(pkg.devDependencies.vite).toMatch(/^\^/);
		expect(JSON.stringify(pkg)).not.toContain('workspace:');
		expect(read(path.join(target, 'fxmanifest.lua'))).toMatch(/^name "my-shop"$/m);
	});

	it('links the packages of a local clone', () => {
		const target = path.join(temp(), 'phone');
		create({ templates: examples, template: 'phone', target, source: { kind: 'local', repo } });
		const pkg = JSON.parse(read(path.join(target, 'web/package.json')));
		const posix = repo.split(path.sep).join('/');
		expect(pkg.devDependencies.svelte).toBe(`link:${posix}/packages/svelte`);
		expect(pkg.devDependencies['@sveltefx/kit']).toBe(`link:${posix}/packages/kit`);
		expect(pkg.devDependencies['@sveltefx/vite']).toBe(`link:${posix}/packages/vite-plugin`);
		expect(read(path.join(target, 'README.md'))).toContain('linked from your clone');
	});

	it('refuses a folder that is not empty, an invalid name or an unknown template', () => {
		const dir = path.join(temp(), 'busy');
		fs.mkdirSync(dir);
		fs.writeFileSync(path.join(dir, 'keep.txt'), 'x');
		const source = { kind: 'npm' as const, versions: VERSIONS };
		expect(() => create({ templates: examples, template: 'minimal', target: dir, source })).toThrow(
			/not empty/
		);
		expect(read(path.join(dir, 'keep.txt'))).toBe('x');

		const empty = path.join(temp(), 'ok');
		expect(() =>
			create({ templates: examples, template: 'minimal', target: empty, name: 'My Hud', source })
		).toThrow(/not a valid resource name/);
		expect(() =>
			// @ts-expect-error unknown template
			create({ templates: examples, template: 'garage', target: empty, source })
		).toThrow(/unknown template/);
		expect(() =>
			create({
				templates: examples,
				template: 'minimal',
				target: empty,
				source: { kind: 'local', repo: temp() }
			})
		).toThrow(/not a SvelteFX clone/);
		expect(fs.existsSync(empty)).toBe(false);
	});

	it('creates every template', () => {
		for (const template of ['minimal', 'hud', 'kit', 'phone'] as const) {
			const target = path.join(temp(), template);
			const result = create({
				templates: examples,
				template,
				target,
				name: `my-${template}`,
				source: { kind: 'npm', versions: VERSIONS }
			});
			expect(result.files).toContain('web/src/main.ts');
			expect(read(path.join(target, 'fxmanifest.lua'))).toMatch(
				new RegExp(`^name "my-${template}"$`, 'm')
			);
		}
	});

	it('creates into an existing empty folder', () => {
		const dir = path.join(temp(), 'hud');
		fs.mkdirSync(dir);
		const result = create({
			templates: examples,
			template: 'minimal',
			target: dir,
			source: { kind: 'npm', versions: VERSIONS }
		});
		expect(result.name).toBe('hud');
		expect(fs.existsSync(path.join(dir, 'fxmanifest.lua'))).toBe(true);
	});
});

describe('resolve_dependencies', () => {
	it('keeps registry ranges and fails on an unknown workspace package', () => {
		const source = { kind: 'npm' as const, versions: VERSIONS };
		expect(resolve_dependencies({ vite: '^7.3.5' }, source)).toEqual({ vite: '^7.3.5' });
		expect(() => resolve_dependencies({ '@sveltefx/nope': 'workspace:*' }, source)).toThrow(
			/no published version/
		);
		expect(() =>
			resolve_dependencies({ '@sveltefx/nope': 'workspace:*' }, { kind: 'local', repo })
		).toThrow(/not a package of the SvelteFX clone/);
	});

	it('finds every package of the clone', () => {
		const packages = local_packages(repo);
		for (const name of ['svelte', '@sveltefx/fivem-bridge', '@sveltefx/kit', '@sveltefx/vite']) {
			expect(packages.has(name)).toBe(true);
		}
	});
});

describe('validate_name', () => {
	it('accepts resource names and rejects the rest', () => {
		expect(validate_name('my-hud')).toBeNull();
		expect(validate_name('hud_2.0')).toBeNull();
		expect(validate_name('MyHud')).not.toBeNull();
		expect(validate_name('-hud')).not.toBeNull();
		expect(validate_name('my hud')).not.toBeNull();
		expect(validate_name('a'.repeat(65))).not.toBeNull();
	});
});

describe('parse_args', () => {
	it('reads the folder and the options', () => {
		expect(parse_args(['my-hud'])).toEqual({ target: 'my-hud', npm: false, help: false });
		expect(parse_args(['x', '-t', 'kit', '--name', 'shop'])).toMatchObject({
			target: 'x',
			template: 'kit',
			name: 'shop'
		});
		expect(parse_args(['--template=phone', 'x', '--local=../SvelteFX'])).toMatchObject({
			template: 'phone',
			local: '../SvelteFX'
		});
		expect(parse_args(['--help']).help).toBe(true);
		expect(parse_args(['x', '--npm']).npm).toBe(true);
	});

	it('rejects unknown, incomplete or conflicting options', () => {
		expect(() => parse_args(['--nope'])).toThrow(/unknown option/);
		expect(() => parse_args(['-t'])).toThrow(/needs a value/);
		expect(() => parse_args(['-t', 'garage'])).toThrow(/unknown template/);
		expect(() => parse_args(['a', 'b'])).toThrow(/unexpected argument/);
		expect(() => parse_args(['a', '--npm', '--local', '.'])).toThrow(/exclude each other/);
	});
});
