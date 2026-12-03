import type { Plugin, UserConfig } from 'vite';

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
}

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

	return {
		name: 'sveltefx:fivem',

		config(user) {
			const build = user.build ?? {};
			const config: UserConfig = {
				base: user.base ?? './',
				build: {
					outDir: build.outDir ?? options.outDir ?? 'dist',
					emptyOutDir: build.emptyOutDir ?? true,
					target: build.target ?? options.target ?? 'es2022',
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

		// `post`: Vite only adds index.html to the bundle in its own generateBundle hook.
		generateBundle: {
			order: 'post',
			handler(_, bundle) {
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
