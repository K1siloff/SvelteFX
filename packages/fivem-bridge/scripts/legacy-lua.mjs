// Writes lua/sveltefx.legacy.lua, the Lua 5.4 build of lua/sveltefx.lua for FiveM on GTA V Legacy.
// The only Lua 5.5 syntax the bridge uses is the `global` declarations at the top: Lua 5.4 rejects
// them, and without them `SvelteFX` is an ordinary global. Everything else is the same file, and
// `pnpm test:lua` runs the whole suite on both (Lua 5.5 and 5.4 VMs).
//
//   node scripts/legacy-lua.mjs           write the file (run by `pnpm build`)
//   node scripts/legacy-lua.mjs --check   exit 1 if it is out of date
/* eslint-disable no-console -- command-line script */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lua');

/** @param {string} source */
export function toLegacy(source) {
	const replace = (text, from, to) => {
		if (!text.includes(from)) throw new Error(`sveltefx.lua changed: "${from}" not found`);
		return text.replace(from, to);
	};
	let out = replace(
		source,
		'-- Target: FiveM for GTA V Enhanced, Lua 5.5. Pairs with the `@sveltefx/fivem-bridge` npm package.',
		"-- Target: FiveM for GTA V Legacy, Lua 5.4 (`lua54 'yes'` in fxmanifest.lua). Pairs with the\n" +
			'-- `@sveltefx/fivem-bridge` npm package. Generated from sveltefx.lua (GTA V Enhanced, Lua 5.5)\n' +
			'-- by scripts/legacy-lua.mjs: do not edit.'
	);
	out = replace(out, '{ "sveltefx.lua", "client.lua" }', '{ "sveltefx.legacy.lua", "client.lua" }');
	out = replace(
		out,
		'-- Lua 5.5: only `SvelteFX` may be assigned as a global; every other global is read-only,\n' +
			'-- so an accidental global assignment is a compile error.\n' +
			'global SvelteFX\n' +
			'global<const> *\n',
		'-- Lua 5.4 has no `global` declarations: `SvelteFX` is the only global this file assigns.\n'
	);
	if (/^\s*global\b/m.test(out)) throw new Error('sveltefx.lua has another `global` declaration');
	return out;
}

const source = fs.readFileSync(path.join(dir, 'sveltefx.lua'), 'utf8');
const target = path.join(dir, 'sveltefx.legacy.lua');
const legacy = toLegacy(source);

if (process.argv.includes('--check')) {
	const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
	if (current !== legacy) {
		console.error('lua/sveltefx.legacy.lua is out of date: run `node scripts/legacy-lua.mjs`');
		process.exit(1);
	}
} else {
	fs.writeFileSync(target, legacy);
	console.log('wrote lua/sveltefx.legacy.lua');
}
