// Copies the Lua half of the bridge into the resource, next to client.lua.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pkg = path.dirname(require.resolve('@sveltefx/fivem-bridge/package.json'));
const resource = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

fs.mkdirSync(path.join(resource, 'lua'), { recursive: true });
fs.copyFileSync(path.join(pkg, 'lua/sveltefx.lua'), path.join(resource, 'lua/sveltefx.lua'));
console.log('copied lua/sveltefx.lua');
