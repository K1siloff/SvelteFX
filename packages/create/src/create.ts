import fs from 'node:fs';
import path from 'node:path';

export const TEMPLATES = ['minimal', 'hud', 'kit', 'phone'] as const;
export type Template = (typeof TEMPLATES)[number];

export interface TemplateInfo {
	/** One line shown by the CLI. */
	description: string;
	/** How to open the page in game, once the resource is started. */
	open: string;
}

export const TEMPLATE_INFO: Record<Template, TemplateInfo> = {
	minimal: {
		description: 'HUD fed by Lua and a panel calling a Lua callback (bridge only)',
		open: 'type /sfxdemo in the chat'
	},
	hud: {
		description: 'Player HUD: status rings, speedometer, compass, fed by Lua at tick rate',
		open: 'it shows when the resource starts (/hud toggles it, /hudunits switches km/h and mph)'
	},
	kit: {
		description:
			'2000-slot inventory, shop menu, form dialog, notifications, saved settings (@sveltefx/kit)',
		open: 'type /sfxkit in the chat'
	},
	phone: {
		description: 'Smartphone: contacts, messages, bank and settings apps with a router',
		open: 'press F1 or type /phone in the chat'
	}
};

/**
 * Where the SvelteFX packages come from.
 * - `npm`: the published packages, at the given versions (`svelte` is the forked core, installed
 *   under the name `svelte` through an npm alias);
 * - `local`: a built clone of the SvelteFX repository, linked with `link:` (pnpm).
 */
export type Source =
	| { kind: 'npm'; versions: Record<string, string> }
	| { kind: 'local'; repo: string };

export interface CreateOptions {
	/** Folder containing one folder per template (the repository's `examples/` or `templates/`). */
	templates: string;
	template: Template;
	/** Folder to create. It must not exist or be empty. */
	target: string;
	/** Resource name: what `ensure` uses. Defaults to the name of the target folder. */
	name?: string;
	source: Source;
}

export interface CreateResult {
	name: string;
	target: string;
	/** Files written, relative to `target`, with `/` separators, sorted. */
	files: string[];
}

/** FiveM resource names are folder names; npm also needs them in lower case. */
const NAME = /^[a-z0-9][a-z0-9._-]*$/;

/** Generated or machine-specific folders of the templates, never copied. */
const SKIPPED = new Set(['node_modules', 'dist', 'lua', '.vite', '.svelte-kit']);

export function validate_name(name: string): string | null {
	if (!NAME.test(name)) {
		return `"${name}" is not a valid resource name: use lower-case letters, digits, ".", "_" or "-", starting with a letter or a digit`;
	}
	if (name.length > 64) return `"${name}" is too long (64 characters at most)`;
	return null;
}

function copy_dir(from: string, to: string, files: string[], prefix: string) {
	fs.mkdirSync(to, { recursive: true });
	for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
		if (SKIPPED.has(entry.name)) continue;
		// the template's README describes the example inside the repository; a new one is written
		if (prefix === '' && entry.name === 'README.md') continue;
		const source = path.join(from, entry.name);
		const destination = path.join(to, entry.name);
		const relative = prefix + entry.name;
		if (entry.isDirectory()) {
			copy_dir(source, destination, files, relative + '/');
		} else if (entry.isFile()) {
			fs.copyFileSync(source, destination);
			files.push(relative);
		}
	}
}

/** Names of the workspace packages of a SvelteFX clone, mapped to their folders. */
export function local_packages(repo: string): Map<string, string> {
	const packages = new Map<string, string>();
	const root = path.join(repo, 'packages');
	for (const dir of fs.readdirSync(root)) {
		const file = path.join(root, dir, 'package.json');
		if (!fs.existsSync(file)) continue;
		const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as { name?: string };
		if (pkg.name) packages.set(pkg.name, path.join(root, dir));
	}
	return packages;
}

function to_posix(file: string) {
	return file.split(path.sep).join('/');
}

/** Replaces the `workspace:` dependencies of a template by published or linked ones. */
export function resolve_dependencies(
	dependencies: Record<string, string>,
	source: Source
): Record<string, string> {
	const local = source.kind === 'local' ? local_packages(source.repo) : null;
	const resolved: Record<string, string> = {};
	for (const [name, spec] of Object.entries(dependencies)) {
		if (!spec.startsWith('workspace:')) {
			resolved[name] = spec;
			continue;
		}
		if (source.kind === 'local') {
			const dir = local!.get(name);
			if (!dir) throw new Error(`${name} is not a package of the SvelteFX clone ${source.repo}`);
			resolved[name] = `link:${to_posix(dir)}`;
			continue;
		}
		const version = source.versions[name];
		if (!version) throw new Error(`no published version known for ${name}`);
		// the forked core is published as @sveltefx/svelte and installed under the name svelte
		resolved[name] = name === 'svelte' ? `npm:@sveltefx/svelte@^${version}` : `^${version}`;
	}
	return resolved;
}

function readme(name: string, template: Template, source: Source) {
	const local =
		source.kind === 'local'
			? `\nThe SvelteFX packages are linked from your clone at \`${to_posix(source.repo)}\`: run \`pnpm build\` there after pulling it, then build this page again.\n`
			: '';
	return `# ${name}

FiveM resource (GTA V Enhanced, Lua 5.5) with a Svelte NUI page built by [SvelteFX](https://github.com/K1siloff/SvelteFX), created from the \`${template}\` template: ${TEMPLATE_INFO[template].description}.
${local}
## Develop in a browser

\`\`\`sh
cd web
pnpm install
pnpm dev
\`\`\`

Outside FiveM the bridge answers the NUI callbacks with the mocks of \`web/src/bridge.ts\`, so the page works without the game.

## Build

\`\`\`sh
cd web
pnpm build   # writes dist/ and copies lua/sveltefx.lua
\`\`\`

The folder is then a resource: put it in your server's \`resources\` folder as \`${name}\` (only \`fxmanifest.lua\`, \`client.lua\`, \`lua/\` and \`dist/\` are needed), add \`ensure ${name}\` to \`server.cfg\` and ${TEMPLATE_INFO[template].open}.

## Files

| File | |
| --- | --- |
| \`fxmanifest.lua\` | \`ui_page\`, files, client scripts |
| \`client.lua\` | Lua 5.5 side: callbacks, commands, messages sent to the page |
| \`web/src/bridge.ts\` | typed contract between Lua and the page, browser mocks |
| \`web/src/\` | the Svelte page |
| \`web/vite.config.ts\` | \`@sveltejs/vite-plugin-svelte\` + \`@sveltefx/vite\` |
`;
}

const GITIGNORE = `node_modules/
dist/
lua/
`;

/** Creates a resource from a template. Throws, without writing anything, on invalid options. */
export function create(options: CreateOptions): CreateResult {
	const target = path.resolve(options.target);
	const name = options.name ?? path.basename(target);
	const error = validate_name(name);
	if (error) throw new Error(error);
	if (!TEMPLATES.includes(options.template)) {
		throw new Error(`unknown template "${options.template}" (${TEMPLATES.join(', ')})`);
	}
	const from = path.join(options.templates, options.template);
	if (!fs.existsSync(path.join(from, 'fxmanifest.lua'))) {
		throw new Error(`template "${options.template}" not found in ${options.templates}`);
	}
	if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
		throw new Error(`${target} is not empty`);
	}
	if (options.source.kind === 'local') {
		for (const dir of ['svelte', 'fivem-bridge', 'kit', 'vite-plugin']) {
			if (!fs.existsSync(path.join(options.source.repo, 'packages', dir, 'package.json'))) {
				throw new Error(`${options.source.repo} is not a SvelteFX clone (no packages/${dir})`);
			}
		}
	}

	// resolve the dependencies first: an unknown one must fail before anything is written
	const pkg_file = path.join(from, 'web', 'package.json');
	const pkg = JSON.parse(fs.readFileSync(pkg_file, 'utf8')) as Record<string, unknown>;
	for (const field of ['dependencies', 'devDependencies'] as const) {
		const dependencies = pkg[field] as Record<string, string> | undefined;
		if (dependencies) pkg[field] = resolve_dependencies(dependencies, options.source);
	}
	pkg.name = name;
	pkg.version = '0.1.0';

	const files: string[] = [];
	copy_dir(from, target, files, '');

	fs.writeFileSync(
		path.join(target, 'web', 'package.json'),
		JSON.stringify(pkg, null, '\t') + '\n'
	);

	const manifest = path.join(target, 'fxmanifest.lua');
	fs.writeFileSync(
		manifest,
		fs.readFileSync(manifest, 'utf8').replace(/^name ".*"$/m, `name "${name}"`)
	);

	const html = path.join(target, 'web', 'index.html');
	if (fs.existsSync(html)) {
		fs.writeFileSync(
			html,
			fs.readFileSync(html, 'utf8').replace(/<title>[^<]*<\/title>/, `<title>${name}</title>`)
		);
	}

	fs.writeFileSync(path.join(target, 'README.md'), readme(name, options.template, options.source));
	fs.writeFileSync(path.join(target, '.gitignore'), GITIGNORE);
	files.push('README.md', '.gitignore');

	return { name, target, files: files.sort() };
}
