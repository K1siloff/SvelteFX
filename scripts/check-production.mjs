// The production builds of the examples must contain none of the development instrumentation:
// the runtime's DevTools hook, the DevTools panel, the leak detection, or the file names a
// development compile writes into components. Run after `pnpm build:examples`.
//
// To prove the markers would be seen, the kit example is also built in development mode into a
// temporary folder, where every one of them must be found.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const EXAMPLES = ['hud', 'kit', 'minimal', 'phone'];

/** [what, test] for each piece of development instrumentation. */
const MARKERS = [
	['runtime DevTools hook', (code) => code.includes('__SVELTEFX_DEVTOOLS__')],
	['DevTools panel', (code) => code.includes('SvelteFX DevTools')],
	['leak detection', (code) => code.includes('in the cleanup of onMount')],
	['component file names', (code) => /["'`][\w./-]*\.svelte["'`]/.test(code)]
];

function bundle_of(dist) {
	const assets = join(dist, 'assets');
	return readdirSync(assets)
		.filter((file) => file.endsWith('.js'))
		.map((file) => readFileSync(join(assets, file), 'utf8'))
		.join('\n');
}

let failed = false;
for (const example of EXAMPLES) {
	const code = bundle_of(join('examples', example, 'dist'));
	const found = MARKERS.filter(([, test]) => test(code)).map(([what]) => what);
	if (found.length) {
		failed = true;
		console.error(`FAIL examples/${example}: ${found.join(', ')} in the production build`);
	} else {
		console.log(`ok   examples/${example}: no development instrumentation`);
	}
}

const out = mkdtempSync(join(tmpdir(), 'sveltefx-dev-build-'));
try {
	const web = resolve('examples/kit/web');
	const vite = createRequire(join(web, 'package.json')).resolve('vite/package.json');
	const bin = join(dirname(vite), JSON.parse(readFileSync(vite, 'utf8')).bin.vite);
	execFileSync(
		process.execPath,
		[
			bin,
			'build',
			'--mode',
			'development',
			'--outDir',
			out,
			'--emptyOutDir',
			'--logLevel',
			'error'
		],
		{
			cwd: web,
			stdio: 'inherit',
			// without it, `vite build` keeps import.meta.env.DEV false whatever the mode
			env: { ...process.env, NODE_ENV: 'development' }
		}
	);
	const code = bundle_of(out);
	const missing = MARKERS.filter(([, test]) => !test(code)).map(([what]) => what);
	if (missing.length) {
		failed = true;
		console.error(
			`FAIL the development build of examples/kit lacks: ${missing.join(', ')} (markers out of date)`
		);
	} else {
		console.log('ok   the same markers are all found in a development build of examples/kit');
	}
} finally {
	rmSync(out, { recursive: true, force: true });
}

if (failed) process.exit(1);
