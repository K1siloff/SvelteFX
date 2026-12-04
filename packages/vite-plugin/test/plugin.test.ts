import fs from 'node:fs';
import path from 'node:path';
import { build, type ConfigEnv, type UserConfig } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { findAbsoluteUrls, findUnsupported, sveltefx } from '../src/index.js';

const dirs: string[] = [];

function project(files: Record<string, string>) {
	// Not in os.tmpdir(): on macOS it is behind a symlink (/var -> /private/var) and on Windows CI
	// it is a short 8.3 path (RUNNER~1); Vite then sees the HTML entry as outside the root.
	const parent = path.join(import.meta.dirname, '.tmp');
	fs.mkdirSync(parent, { recursive: true });
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(parent, 'project-')));
	dirs.push(root);
	for (const [name, content] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		fs.writeFileSync(path.join(root, name), content);
	}
	return root;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('findAbsoluteUrls', () => {
	it('finds root-absolute URLs only', () => {
		expect(
			findAbsoluteUrls(
				'<script src="/assets/a.js"></script><link href="./b.css"><img src="//cdn/x.png"><a href=\'/c\'>',
				'html'
			)
		).toEqual(['/assets/a.js', '/c']);
		expect(
			findAbsoluteUrls('a{background:url(/img.png)} b{background:url("./ok.png")}', 'css')
		).toEqual(['/img.png']);
	});
});

describe('findUnsupported', () => {
	it('reports CSS newer than the configured Chromium, with its position', () => {
		const css =
			'a {\n  color: color-mix(in srgb, red, blue);\n  translate: 4px;\n}\n.b:has(.c) { height: 10dvh }';
		const issues = findUnsupported(css, 'css', 103);
		expect(issues.map((i) => [i.feature, i.line, i.column])).toEqual([
			['color-mix()', 2, 10],
			['translate / scale / rotate properties', 3, 3],
			[':has()', 5, 3],
			['dvh / svh / lvh units', 5, 22]
		]);
		expect(issues[0].message).toContain('needs Chromium 111');
		// a newer CEF has them
		expect(findUnsupported(css, 'css', 120)).toEqual([]);
	});

	it('reports style:translate / scale / rotate directives of a template', () => {
		const component = '<span style:translate="{x}px 0" style:transform="scale(2)"></span>';
		const issues = findUnsupported(component, 'svelte', 103);
		expect(issues.map((i) => [i.feature, i.column])).toEqual([
			['style:translate / style:scale / style:rotate', 7]
		]);
		expect(issues[0].message).toContain('style:transform');
		expect(findUnsupported(component, 'svelte', 104)).toEqual([]);
	});

	it('always reports backdrop-filter, which has nothing to blur over the game', () => {
		const [issue] = findUnsupported('.x { backdrop-filter: blur(8px) }', 'css', 130);
		expect(issue.feature).toBe('backdrop-filter');
		expect(issue.message).toMatch(/no effect in FiveM NUI.*glass/);
	});

	it('checks styles and scripts of a component separately, and skips comments', () => {
		const component = [
			'<script>',
			'\t// list.toSorted() is not used',
			'\tconst sorted = list.toSorted();',
			'</script>',
			'<p class="translate">translate: is text here</p>',
			'<style>',
			'\t/* :has( in a comment */',
			'\tp { transform: translate(2px); text-wrap: balance; }',
			'</style>'
		].join('\n');
		expect(findUnsupported(component, 'svelte', 103).map((i) => [i.feature, i.line])).toEqual([
			['Array toSorted / toReversed / toSpliced', 3],
			['text-wrap: balance', 8]
		]);
	});

	it('leaves transform functions and transition shorthands alone', () => {
		expect(
			findUnsupported(
				'a { transform: rotate(3deg) scale(1.1); transition: scale 0.2s; animation-timing-function: linear }',
				'css',
				103
			)
		).toEqual([]);
	});
});

describe('sveltefx() vite plugin', () => {
	it('emits relative asset URLs that work in NUI', async () => {
		const root = project({
			'index.html':
				'<!doctype html><div id="app"></div><script type="module" src="./main.js"></script>',
			'main.js': 'import "./style.css"; document.getElementById("app").textContent = "ok";',
			'style.css': 'body { color: red }'
		});

		await build({
			root,
			logLevel: 'silent',
			plugins: [sveltefx({ outDir: 'out' })]
		});

		const html = fs.readFileSync(path.join(root, 'out/index.html'), 'utf8');
		expect(html).toMatch(/src="\.\/assets\/[^"]+\.js"/);
		expect(html).toMatch(/href="\.\/assets\/[^"]+\.css"/);
		expect(findAbsoluteUrls(html, 'html')).toEqual([]);
		expect(html).not.toContain('modulepreload-polyfill');
	});

	it('keeps values set in vite.config', async () => {
		const plugin = sveltefx({ outDir: 'ignored', target: 'es2020' });
		const hook = plugin.config as (config: UserConfig, env: ConfigEnv) => UserConfig;
		const config = hook.call(
			{},
			{ base: '/custom/', build: { outDir: 'mine' } },
			{ command: 'build', mode: 'production' }
		);
		expect(config.base).toBe('/custom/');
		expect(config.build?.outDir).toBe('mine');
		expect(config.build?.target).toBe('es2020');
		expect(config.build?.cssTarget).toBe('chrome103');
		const newer = (sveltefx({ chromium: 120 }).config as typeof hook).call(
			{},
			{},
			{ command: 'build', mode: 'production' }
		);
		expect(newer.build?.cssTarget).toBe('chrome120');
	});

	it('warns about unsupported features with the file and line', async () => {
		const root = project({
			'index.html': '<!doctype html><script type="module" src="./main.js"></script>',
			'main.js': 'import "./style.css";\nconsole.log([3, 1].toSorted());',
			'style.css': 'body {\n  backdrop-filter: blur(4px);\n}'
		});
		const warnings: string[] = [];
		await build({
			root,
			logLevel: 'silent',
			plugins: [sveltefx({ outDir: 'out' })],
			build: {
				rollupOptions: {
					onwarn(warning) {
						warnings.push(
							`${warning.id?.split('/').pop()}:${warning.loc?.line} ${warning.message}`
						);
					}
				}
			}
		});
		expect(warnings).toEqual([
			expect.stringMatching(/^main\.js:2 .*toSorted.*needs Chromium 110/),
			expect.stringMatching(/^style\.css:2 .*backdrop-filter has no effect/)
		]);

		// with the kit's glass engine in the bundle, backdrop-filter is rendered: no warning
		fs.writeFileSync(
			path.join(root, 'main.js'),
			'import "./style.css";\ndocument.body.setAttribute("data-glass", "");'
		);
		warnings.length = 0;
		await build({
			root,
			logLevel: 'silent',
			plugins: [sveltefx({ outDir: 'out' })],
			build: {
				rollupOptions: {
					onwarn: (warning) => void warnings.push(warning.message)
				}
			}
		});
		expect(warnings).toEqual([]);
	});

	it('fails the build on root-absolute URLs', async () => {
		const root = project({
			'index.html':
				'<!doctype html><img src="/logo.png"><script type="module" src="./main.js"></script>',
			'main.js': 'console.log(1)'
		});

		await expect(
			build({
				root,
				logLevel: 'silent',
				plugins: [sveltefx({ outDir: 'out' })]
			})
		).rejects.toThrow(/root-absolute URLs[\s\S]*index\.html: \/logo\.png/);

		await expect(
			build({
				root,
				logLevel: 'silent',
				plugins: [sveltefx({ outDir: 'out', checkPaths: false })]
			})
		).resolves.toBeDefined();
	});
});
