// What a page can use in the Chromium that FiveM embeds (CEF), which is older than the browser it is
// developed in: features newer than that version work in `vite dev` and fail, or do nothing, in the
// game. These checks read the source files, so each warning points at the line that uses it.

/** A feature used by a source file that the configured NUI Chromium lacks. */
export interface BrowserIssue {
	/** What is used, as written in the source. */
	feature: string;
	/** First Chromium version that has it; 0 for things that never work over the game. */
	since: number;
	line: number;
	column: number;
	message: string;
}

interface Rule {
	feature: string;
	since: number;
	pattern: RegExp;
	/** Where the pattern applies. */
	in: 'css' | 'js';
	hint?: string;
}

const RULES: Rule[] = [
	{
		feature: 'backdrop-filter',
		since: 0,
		in: 'css',
		pattern: /(?<![\w-])backdrop-filter\s*:/g,
		hint: 'the game is not part of the page, so there is nothing behind the element to blur. The glass engine of @sveltefx/kit renders it from the game image: call `startGlass()`, or use `glass` on an element'
	},
	{ feature: ':has()', since: 105, in: 'css', pattern: /:has\(/g },
	{ feature: '@container', since: 105, in: 'css', pattern: /@container\b/g },
	{
		feature: 'container-type',
		since: 105,
		in: 'css',
		pattern: /(?<![\w-])container-type\s*:/g
	},
	{
		feature: 'translate / scale / rotate properties',
		since: 104,
		in: 'css',
		pattern: /(?<![\w-])(?:translate|scale|rotate)\s*:(?!:)/g,
		hint: 'use `transform` instead'
	},
	{
		feature: 'dvh / svh / lvh units',
		since: 108,
		in: 'css',
		pattern: /(?<![\w.-])\d*\.?\d+(?:dvh|svh|lvh|dvw|svw|lvw|dvb|dvi)\b/g,
		hint: 'NUI pages do not resize with a browser toolbar: `vh` / `vw` are the same there'
	},
	{
		feature: 'linear() easing',
		since: 113,
		in: 'css',
		pattern: /(?<![\w-])linear\(/g,
		hint: 'springs from @sveltefx/kit (`springEasing`, `animate`) work without it'
	},
	{
		feature: 'style:translate / style:scale / style:rotate',
		since: 104,
		in: 'js',
		pattern: /(?<![\w-])style:(?:translate|scale|rotate)(?![\w-])/g,
		hint: 'write `style:transform` instead'
	},
	{ feature: 'color-mix()', since: 111, in: 'css', pattern: /color-mix\(/g },
	{
		feature: 'oklch() / oklab() / lch() / lab()',
		since: 111,
		in: 'css',
		pattern: /(?<![\w-])(?:oklch|oklab|lch|lab)\(/g
	},
	{
		feature: 'text-wrap: balance',
		since: 114,
		in: 'css',
		pattern: /text-wrap\s*:\s*balance/g
	},
	{
		feature: 'text-wrap: pretty',
		since: 117,
		in: 'css',
		pattern: /text-wrap\s*:\s*pretty/g
	},
	{
		feature: 'subgrid',
		since: 117,
		in: 'css',
		pattern: /(?<![\w-])subgrid\b/g
	},
	{
		feature: '@starting-style',
		since: 117,
		in: 'css',
		pattern: /@starting-style\b/g
	},
	{ feature: '@scope', since: 118, in: 'css', pattern: /@scope\b/g },
	{
		feature: 'Array toSorted / toReversed / toSpliced',
		since: 110,
		in: 'js',
		pattern: /\.(?:toSorted|toReversed|toSpliced)\(/g,
		hint: 'copy then sort: `[...list].sort()`'
	},
	{
		feature: 'Object.groupBy / Map.groupBy',
		since: 117,
		in: 'js',
		pattern: /\b(?:Object|Map)\.groupBy\(/g
	},
	{
		feature: 'Promise.withResolvers',
		since: 119,
		in: 'js',
		pattern: /\bPromise\.withResolvers\(/g
	},
	{
		feature: 'Array.fromAsync',
		since: 121,
		in: 'js',
		pattern: /\bArray\.fromAsync\(/g
	},
	{
		feature: 'URL.canParse',
		since: 120,
		in: 'js',
		pattern: /\bURL\.canParse\(/g
	},
	{
		feature: 'AbortSignal.any',
		since: 116,
		in: 'js',
		pattern: /\bAbortSignal\.any\(/g
	},
	{
		feature: 'document.startViewTransition',
		since: 111,
		in: 'js',
		pattern: /\.startViewTransition\(/g
	},
	{
		feature: 'popover API',
		since: 114,
		in: 'js',
		pattern: /\.(?:showPopover|hidePopover|togglePopover)\(/g
	},
	{
		feature: 'checkVisibility()',
		since: 105,
		in: 'js',
		pattern: /\.checkVisibility\(/g
	},
	{
		feature: 'scrollend event',
		since: 114,
		in: 'js',
		pattern: /['"]scrollend['"]|\bonscrollend\b/g
	}
];

/** Byte ranges of `<style>` blocks in a component, `[start, end)`. */
function style_ranges(source: string): Array<[number, number]> {
	const ranges: Array<[number, number]> = [];
	for (const match of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/g)) {
		const start = (match.index ?? 0) + match[0].indexOf('>') + 1;
		ranges.push([start, start + match[1].length]);
	}
	return ranges;
}

/** Ranges of comments, which mention features without using them. */
function comment_ranges(source: string, kind: 'css' | 'js' | 'svelte'): Array<[number, number]> {
	const pattern =
		kind === 'css'
			? /\/\*[\s\S]*?\*\//g
			: /\/\*[\s\S]*?\*\/|(?<![:'"\w])\/\/[^\n]*|<!--[\s\S]*?-->/g;
	return Array.from(source.matchAll(pattern), (m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
}

const inside = (ranges: Array<[number, number]>, at: number) =>
	ranges.some(([start, end]) => at >= start && at < end);

function position(source: string, at: number) {
	let line = 1;
	let last = -1;
	for (let i = source.indexOf('\n'); i !== -1 && i < at; i = source.indexOf('\n', i + 1)) {
		line++;
		last = i;
	}
	return { line, column: at - last };
}

/**
 * Features of `source` that the given Chromium version lacks. `kind` is the file type:
 * `.svelte` files are checked as CSS inside `<style>` and as JavaScript elsewhere.
 */
export function findUnsupported(
	source: string,
	kind: 'css' | 'js' | 'svelte',
	chromium: number
): BrowserIssue[] {
	const styles = kind === 'svelte' ? style_ranges(source) : [];
	const comments = comment_ranges(source, kind);
	const issues: BrowserIssue[] = [];
	for (const rule of RULES) {
		if (rule.since !== 0 && rule.since <= chromium) continue;
		if (kind !== 'svelte' && rule.in !== kind) continue;
		for (const match of source.matchAll(rule.pattern)) {
			const at = match.index ?? 0;
			if (inside(comments, at)) continue;
			if (kind === 'svelte' && (rule.in === 'css') !== inside(styles, at)) continue;
			const { line, column } = position(source, at);
			const what =
				rule.since === 0
					? `${rule.feature} has no effect in FiveM NUI on its own`
					: `${rule.feature} needs Chromium ${rule.since}; FiveM's CEF is configured as ${chromium}`;
			issues.push({
				feature: rule.feature,
				since: rule.since,
				line,
				column,
				message: rule.hint ? `${what}: ${rule.hint}` : what
			});
		}
	}
	return issues.sort((a, b) => a.line - b.line || a.column - b.column);
}
