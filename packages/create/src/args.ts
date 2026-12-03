import { TEMPLATES, type Template } from './create.js';

export interface Arguments {
	target?: string;
	template?: Template;
	name?: string;
	/** Path of a SvelteFX clone to link the packages from. */
	local?: string;
	/** Use the published packages even when running from a clone. */
	npm: boolean;
	help: boolean;
}

export const USAGE = `Usage: create-sveltefx <folder> [options]

Creates a FiveM resource with a SvelteFX NUI page.

Options:
  -t, --template <name>  ${TEMPLATES.join(' | ')} (default: minimal)
  -n, --name <name>      resource name (default: the folder name)
      --local <path>     link the packages of a built SvelteFX clone
      --npm              use the published packages, even when run from a clone
  -h, --help             show this help
`;

/** Parses the command line. Throws on an unknown or incomplete option. */
export function parse_args(argv: string[]): Arguments {
	const args: Arguments = { npm: false, help: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const value = () => {
			const next = argv[++i];
			if (next === undefined || next.startsWith('-')) throw new Error(`${arg} needs a value`);
			return next;
		};
		const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? arg.split(/=(.*)/s) : [arg];
		const read = () => (inline !== undefined ? inline : value());
		switch (flag) {
			case '-h':
			case '--help':
				args.help = true;
				break;
			case '-t':
			case '--template': {
				const template = read();
				if (!(TEMPLATES as readonly string[]).includes(template)) {
					throw new Error(`unknown template "${template}" (${TEMPLATES.join(', ')})`);
				}
				args.template = template as Template;
				break;
			}
			case '-n':
			case '--name':
				args.name = read();
				break;
			case '--local':
				args.local = read();
				break;
			case '--npm':
				args.npm = true;
				break;
			default:
				if (arg.startsWith('-')) throw new Error(`unknown option ${arg}`);
				if (args.target !== undefined) throw new Error(`unexpected argument ${arg}`);
				args.target = arg;
		}
	}
	if (args.npm && args.local !== undefined) throw new Error('--npm and --local exclude each other');
	return args;
}
