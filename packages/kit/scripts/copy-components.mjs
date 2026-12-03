// Copies the Svelte components next to the compiled modules they import (`../virtual.js`...).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const from = path.join(root, 'src', 'components');
const to = path.join(root, 'dist', 'components');
fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });
for (const file of fs.readdirSync(from).filter((f) => f.endsWith('.svelte'))) {
	fs.copyFileSync(path.join(from, file), path.join(to, file));
}
