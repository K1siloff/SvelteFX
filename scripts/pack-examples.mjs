// Packs each built example into a zip that is a ready-to-start FiveM resource, for the GitHub
// release: fxmanifest.lua, client.lua, README.md, dist/ and lua/ (the page sources and their
// workspace dependencies stay in the repository). Run after `pnpm build && pnpm build:examples`.
//
//   node scripts/pack-examples.mjs            writes release/<resource name>.zip
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const out_dir = path.join(root, 'release');
const EXAMPLES = ['minimal', 'hud', 'kit', 'phone'];
const FILES = ['fxmanifest.lua', 'client.lua', 'README.md'];
const FOLDERS = ['dist', 'lua'];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

/** @param {Buffer} data */
function crc32(data) {
	let crc = 0xffffffff;
	for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

/**
 * A zip archive (deflate, no extra fields) of `entries`, with a fixed date so that the same
 * build gives the same archive.
 * @param {Array<{ name: string, data: Buffer }>} entries
 */
function zip(entries) {
	const DOS_TIME = 0; // 00:00:00
	const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01
	/** @type {Buffer[]} */
	const chunks = [];
	/** @type {Buffer[]} */
	const directory = [];
	let offset = 0;
	for (const entry of entries) {
		const name = Buffer.from(entry.name, 'utf8');
		const compressed = zlib.deflateRawSync(entry.data, { level: 9 });
		const crc = crc32(entry.data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4); // version needed
		local.writeUInt16LE(0x0800, 6); // UTF-8 names
		local.writeUInt16LE(8, 8); // deflate
		local.writeUInt16LE(DOS_TIME, 10);
		local.writeUInt16LE(DOS_DATE, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(compressed.length, 18);
		local.writeUInt32LE(entry.data.length, 22);
		local.writeUInt16LE(name.length, 26);
		chunks.push(local, name, compressed);

		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4); // made by
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(0x0800, 8);
		central.writeUInt16LE(8, 10);
		central.writeUInt16LE(DOS_TIME, 12);
		central.writeUInt16LE(DOS_DATE, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(compressed.length, 20);
		central.writeUInt32LE(entry.data.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(offset, 42);
		directory.push(central, name);
		offset += local.length + name.length + compressed.length;
	}
	const size = directory.reduce((total, chunk) => total + chunk.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(size, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...chunks, ...directory, end]);
}

/** @param {string} dir @returns {string[]} paths relative to `dir`, sorted */
function walk(dir) {
	return fs
		.readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
		.sort();
}

fs.mkdirSync(out_dir, { recursive: true });
for (const example of EXAMPLES) {
	const dir = path.join(root, 'examples', example);
	const manifest = fs.readFileSync(path.join(dir, 'fxmanifest.lua'), 'utf8');
	const name = /^name "([^"]+)"$/m.exec(manifest)?.[1];
	if (!name) throw new Error(`examples/${example}: no name in fxmanifest.lua`);
	for (const folder of FOLDERS) {
		if (!fs.existsSync(path.join(dir, folder))) {
			console.error(`examples/${example}/${folder} is missing: run pnpm build:examples first`);
			process.exit(1);
		}
	}
	const files = [
		...FILES,
		...FOLDERS.flatMap((folder) =>
			walk(path.join(dir, folder)).map((file) => path.join(folder, file))
		)
	];
	// the resource folder inside the zip carries the name `ensure` expects
	const entries = files.map((file) => ({
		name: `${name}/${file.split(path.sep).join('/')}`,
		data: fs.readFileSync(path.join(dir, file))
	}));
	const archive = zip(entries);
	fs.writeFileSync(path.join(out_dir, `${name}.zip`), archive);
	console.log(
		`release/${name}.zip  ${entries.length} files, ${(archive.length / 1024).toFixed(1)} kB`
	);
}
