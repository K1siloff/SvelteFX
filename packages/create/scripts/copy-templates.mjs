// Copies the examples of the repository into templates/, without their generated folders, and
// writes the versions the published templates depend on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repo = path.resolve(root, '..', '..');
const to = path.join(root, 'templates');
const SKIPPED = new Set(['node_modules', 'dist', 'lua', '.vite', '.svelte-kit']);

/** @param {string} from @param {string} dest */
function copy(from, dest) {
	fs.mkdirSync(dest, { recursive: true });
	for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
		if (SKIPPED.has(entry.name)) continue;
		const source = path.join(from, entry.name);
		if (entry.isDirectory()) copy(source, path.join(dest, entry.name));
		else if (entry.isFile()) fs.copyFileSync(source, path.join(dest, entry.name));
	}
}

fs.rmSync(to, { recursive: true, force: true });
for (const template of ['minimal', 'hud', 'kit', 'phone']) {
	copy(path.join(repo, 'examples', template), path.join(to, template));
}

/** @param {string} dir */
const version = (dir) =>
	JSON.parse(fs.readFileSync(path.join(repo, 'packages', dir, 'package.json'), 'utf8')).version;

// the forked core is published as <upstream version>-fx.<n> (docs/versioning.md)
const versions = {
	svelte: `${version('svelte')}-fx.1`,
	'@sveltefx/fivem-bridge': version('fivem-bridge'),
	'@sveltefx/kit': version('kit'),
	'@sveltefx/vite': version('vite-plugin')
};
fs.writeFileSync(path.join(to, 'versions.json'), JSON.stringify(versions, null, '\t') + '\n');
console.log(`copied the templates (${Object.keys(versions).length} versions)`);
