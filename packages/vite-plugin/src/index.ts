import type { Plugin, UserConfig } from 'vite';
import { findUnsupported } from './browser.js';

export { findUnsupported, type BrowserIssue } from './browser.js';

/** Options of the `sveltefx()` Vite plugin. */
export interface SvelteFXViteOptions {
	/**
	 * Build output, relative to the Vite root. Point it inside your resource,
	 * e.g. `'../web/dist'`, and reference it from `fxmanifest.lua`:
	 * `ui_page 'web/dist/index.html'` and `files { 'web/dist/**' }`. Default `'dist'`.
	 */
	outDir?: string;
	/** esbuild/Rolldown target for the NUI browser. Default `'es2022'`. */
	target?: string | string[];
	/**
	 * Fails the build when the output references root-absolute URLs (`/assets/x.js`).
	 * They resolve against the `nui://` origin instead of the resource and load nothing.
	 * Default `true`.
	 */
	checkPaths?: boolean;
	/**
	 * Chromium version of the FiveM NUI browser (CEF). Sets `build.cssTarget`, so modern CSS such
	 * as nesting is lowered for it, and the version `checkBrowser` checks against. Default `103`.
	 * Check yours in the NUI DevTools console with `navigator.userAgent`.
	 */
	chromium?: number;
	/**
	 * Warns, with the file and line, about CSS and JavaScript features that the configured
	 * `chromium` lacks, and about `backdrop-filter` when the page does not include the glass engine
	 * of `@sveltefx/kit` (without it, it blurs nothing over the game). Default `true`.
	 */
	checkBrowser?: boolean;
}

const CHECKED = /\.(svelte|css|pcss|postcss|scss|js|mjs|ts|mts|jsx|tsx)$/;

/** Root-absolute URLs in HTML attributes, not protocol-relative (`//cdn`) ones. */
const HTML_ABSOLUTE = /\b(?:src|href)\s*=\s*["'](\/(?!\/)[^"']*)["']/g;
/** Root-absolute URLs in CSS `url()`. */
const CSS_ABSOLUTE = /url\(\s*["']?(\/(?!\/)[^"')]*)["']?\s*\)/g;

/** Returns the root-absolute URLs referenced by an HTML or CSS file. */
export function findAbsoluteUrls(source: string, kind: 'html' | 'css'): string[] {
	const pattern = kind === 'html' ? HTML_ABSOLUTE : CSS_ABSOLUTE;
	return Array.from(source.matchAll(pattern), (match) => match[1]);
}

/**
 * Configures Vite for a FiveM NUI page:
 * - relative `base` (`./`) so assets load from `https://cfx-nui-<resource>/...`;
 * - no module preload polyfill (NUI runs a modern Chromium);
 * - checks the output for root-absolute URLs that would break in NUI.
 *
 * Values you set yourself in `vite.config` always win.
 */
export function sveltefx(options: SvelteFXViteOptions = {}): Plugin {
	const check_paths = options.checkPaths ?? true;
	const chromium = options.chromium ?? 103;
	const check_browser = options.checkBrowser ?? true;
	const warned = new Set<string>();
	/** `backdrop-filter` uses: fine when the kit's glass engine is in the bundle, reported otherwise. */
	const backdrops: Array<{
		file: string;
		line: number;
		column: number;
		message: string;
	}> = [];

	return {
		name: 'sveltefx:fivem',
		// before other plugins: the original source, so lines match the file
		enforce: 'pre',

		config(user) {
			const build = user.build ?? {};
			const config: UserConfig = {
				base: user.base ?? './',
				build: {
					outDir: build.outDir ?? options.outDir ?? 'dist',
					emptyOutDir: build.emptyOutDir ?? true,
					target: build.target ?? options.target ?? 'es2022',
					cssTarget: build.cssTarget ?? `chrome${chromium}`,
					modulePreload: build.modulePreload ?? { polyfill: false },
					reportCompressedSize: build.reportCompressedSize ?? false
				}
			};
			return config;
		},

		configResolved(config) {
			if (config.command === 'build' && config.base.startsWith('/')) {
				config.logger.warn(
					`[sveltefx] base is "${config.base}". FiveM loads NUI files relative to the resource: use base "./".`
				);
			}
		},

		transform(code, id) {
			if (!check_browser || id.includes('/node_modules/') || id.startsWith('\0')) return;
			const file = id.split('?')[0];
			const match = CHECKED.exec(file);
			// `?` queries are parts of a file already checked whole (styles of a component)
			if (!match || file !== id) return;
			const ext = match[1];
			const kind = ext === 'svelte' ? 'svelte' : /css$/.test(ext) ? 'css' : 'js';
			for (const issue of findUnsupported(code, kind, chromium)) {
				const key = `${file}:${issue.line}:${issue.column}`;
				if (warned.has(key)) continue;
				warned.add(key);
				if (issue.since === 0) {
					backdrops.push({ file, ...issue });
					continue;
				}
				this.warn(`[sveltefx] ${issue.message}`, {
					line: issue.line,
					column: issue.column - 1
				});
			}
		},

		// `post`: Vite only adds index.html to the bundle in its own generateBundle hook.
		generateBundle: {
			order: 'post',
			handler(_, bundle) {
				// the glass engine's attribute name survives minification
				const has_glass = Object.values(bundle).some(
					(file) => file.type === 'chunk' && /["'`]data-glass["'`]/.test(file.code)
				);
				for (const issue of has_glass ? [] : backdrops) {
					this.warn({
						message: `[sveltefx] ${issue.message}`,
						id: issue.file,
						loc: {
							file: issue.file,
							line: issue.line,
							column: issue.column - 1
						}
					});
				}
				backdrops.length = 0;
				warned.clear();
				if (!check_paths) return;
				const problems: string[] = [];

				for (const file of Object.values(bundle)) {
					if (file.type !== 'asset') continue;
					const kind = file.fileName.endsWith('.html')
						? 'html'
						: file.fileName.endsWith('.css')
							? 'css'
							: null;
					if (!kind) continue;
					const source =
						typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source);
					for (const url of findAbsoluteUrls(source, kind)) {
						problems.push(`${file.fileName}: ${url}`);
					}
				}

				if (problems.length > 0) {
					this.error(
						'[sveltefx] root-absolute URLs do not load in FiveM NUI. Use relative paths or files ' +
							'imported from your code instead (or set checkPaths: false):\n  ' +
							problems.join('\n  ')
					);
				}
			}
		}
	};
}

export default sveltefx;
