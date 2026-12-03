import fs from 'node:fs';
import path from 'node:path';
import { build, type ConfigEnv, type UserConfig } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { findAbsoluteUrls, sveltefx } from '../src/index.js';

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

describe('sveltefx() vite plugin', () => {
	it('emits relative asset URLs that work in NUI', async () => {
		const root = project({
			'index.html':
				'<!doctype html><div id="app"></div><script type="module" src="./main.js"></script>',
			'main.js': 'import "./style.css"; document.getElementById("app").textContent = "ok";',
			'style.css': 'body { color: red }'
		});

		await build({ root, logLevel: 'silent', plugins: [sveltefx({ outDir: 'out' })] });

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
	});

	it('fails the build on root-absolute URLs', async () => {
		const root = project({
			'index.html':
				'<!doctype html><img src="/logo.png"><script type="module" src="./main.js"></script>',
			'main.js': 'console.log(1)'
		});

		await expect(
			build({ root, logLevel: 'silent', plugins: [sveltefx({ outDir: 'out' })] })
		).rejects.toThrow(/root-absolute URLs[\s\S]*index\.html: \/logo\.png/);

		await expect(
			build({ root, logLevel: 'silent', plugins: [sveltefx({ outDir: 'out', checkPaths: false })] })
		).resolves.toBeDefined();
	});
});
