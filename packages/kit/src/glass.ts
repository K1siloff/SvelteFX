// Frosted glass, liquid glass and lens for NUI pages, drawn in WebGL.
//
// In FiveM, `backdrop-filter: blur()` does nothing: the NUI page is a transparent layer above the
// game, which is not part of the page, so there is nothing behind an element to blur. This engine
// reads the game image with the WebGL sequence of `CfxTexture` (@citizenfx/three, the one
// screenshot-basic uses) and draws the glass under the elements itself. Only two tiny brightness
// probes (1 and 48x27 pixels) leave the GPU, a few times per second.
//
// From liquidglass-nui. Outside FiveM, the glass shows a canvas or an image (`source`).
import {
	BLUR,
	COPY,
	DOWN,
	DOWN_MASK,
	FINAL,
	FLAG,
	MAX_SHAPES,
	PULL,
	PUSH,
	READ,
	VERT
} from './glass-shaders.js';

/** How an element is drawn. */
export type GlassMode =
	/** Blur only (frosted glass): no distortion, no highlights. */
	| 'blur'
	/** iOS-like liquid glass: a bulged edge that bends what is behind, dispersion, highlights. */
	| 'liquid'
	/** A whole dome that magnifies like a lens. */
	| 'lens';

/** What the glass shows: the game image (FiveM), a canvas or an image. */
export type GlassSource = 'game' | HTMLCanvasElement | HTMLImageElement | null;

/** Settings of a mode. Each one can be overridden per element. */
export interface GlassSettings {
	/** Blur in px (standard deviation, like CSS `blur()`). */
	blur: number;
	/** Strength of the distortion (thickness of the glass, px). 0: none. */
	refraction: number;
	/** Width of the bulged edge, as a fraction of the smaller side (ignored by `lens`). */
	bezel: number;
	/** Highlights and lit edge (0 to 1). */
	light: number;
	/** Drop shadow (0 to 1). */
	shadow: number;
	saturation: number;
	brightness: number;
	/** Liquid merge with neighbouring glass elements (px, 0: never). */
	fusion: number;
	/** Strength of the tint (its color: `tintColor`). */
	tint: number;
}

export interface GlassEngineOptions {
	/** Elements drawn as glass. */
	selector: string;
	/** What the glass shows. Default: `'game'` in FiveM. */
	source: GlassSource;
	/** Replace the CSS `backdrop-filter` of the page by the WebGL blur. Default: on in FiveM. */
	autoBackdrop: boolean;
	/** How often the page is searched for new `backdrop-filter`, after it changed (ms). */
	scanInterval: number;
	/** Default settings of each mode. */
	modes: Record<GlassMode, GlassSettings>;
	/** Widest bulged edge (px). */
	maxBezel: number;
	/** Index of refraction. */
	ior: number;
	/** Chromatic aberration (index difference between red and blue). */
	dispersion: number;
	/** Tint color, RGB from 0 to 1. */
	tintColor: [number, number, number];
	/** Smoothing of the blur from one frame to the next (share of the new frame at 60 FPS; 1: none). */
	temporal: number;
	/** How often `data-glass-backdrop="bright|dark"` is updated (ms). */
	toneInterval: number;
	/** Luminance thresholds of bright / dark (with hysteresis). */
	toneBright: number;
	toneDark: number;
	/** After how many ms of black game image the game image is hooked again. */
	rehookAfter: number;
	/**
	 * Leave the page's own glass out of the game image. In GTA V Enhanced the image FiveM hands to
	 * WebGL already contains the NUI: blurring it would blur the glass and its panels again every
	 * frame, down to black. Then the blur is made of the game around the glass elements (under them,
	 * the colours of their surroundings, live). `'auto'` checks it with a marker pixel when the first
	 * glass appears. Only for the game image.
	 */
	excludeUi: 'auto' | boolean;
	/** Flip the game image if needed. */
	flipX: boolean;
	flipY: boolean;
	/** Draw the background outside the glass. `null`: yes, except for the game. */
	drawBackground: boolean | null;
	/** The light follows the pointer. */
	followPointer: boolean;
	maxDpr: number;
	zIndex: number;
}

/** Engine options: all optional, `modes` is merged deeply. */
export type GlassOptions = Partial<Omit<GlassEngineOptions, 'modes'>> & {
	modes?: { [K in GlassMode]?: Partial<GlassSettings> };
};

/** Settings of one glass element. */
export interface GlassProps extends Partial<GlassSettings> {
	/** `'blur'` (default), `'liquid'` or `'lens'`. */
	mode?: GlassMode;
}

/** `true` when the page runs in the FiveM NUI browser (CitizenFX), not in `vite dev`. */
export const isFiveM: boolean =
	typeof window !== 'undefined' &&
	(typeof (window as unknown as { GetParentResourceName?: unknown }).GetParentResourceName ===
		'function' ||
		/CitizenFX/i.test(navigator.userAgent));

/** Default settings of each glass mode, used by `Glass.svelte` and `data-glass`. */
export const GLASS_MODES: Record<GlassMode, GlassSettings> = {
	blur: {
		blur: 14,
		refraction: 0,
		bezel: 0,
		light: 0,
		shadow: 0,
		saturation: 1.15,
		brightness: 1,
		fusion: 0,
		tint: 0
	},
	liquid: {
		blur: 0,
		refraction: 70,
		bezel: 0.28,
		light: 1,
		shadow: 0.3,
		saturation: 1.1,
		brightness: 1.02,
		fusion: 0,
		tint: 0.03
	},
	lens: {
		blur: 0,
		refraction: 70,
		bezel: 0.5,
		light: 1,
		shadow: 0.3,
		saturation: 1.1,
		brightness: 1.02,
		fusion: 0,
		tint: 0.03
	}
};

const DEFAULTS: GlassEngineOptions = {
	selector: '[data-glass]',
	source: null,
	autoBackdrop: isFiveM,
	scanInterval: 500,
	modes: GLASS_MODES,
	maxBezel: 60,
	ior: 1.5,
	dispersion: 0.05,
	tintColor: [1, 1, 1],
	temporal: 0.5,
	toneInterval: 200,
	toneBright: 0.62,
	toneDark: 0.5,
	rehookAfter: 3000,
	excludeUi: 'auto',
	flipX: false,
	flipY: false,
	drawBackground: null,
	followPointer: true,
	maxDpr: 2,
	zIndex: -1
};

const MARK_SIZE = 4;
const MARK_FRAMES = 40;
const PROBE_W = 48;
const PROBE_H = 27;

const ATTRIBUTES: Record<keyof GlassSettings, string> = {
	blur: 'data-glass-blur',
	refraction: 'data-glass-refraction',
	bezel: 'data-glass-bezel',
	light: 'data-glass-light',
	shadow: 'data-glass-shadow',
	saturation: 'data-glass-saturation',
	brightness: 'data-glass-brightness',
	fusion: 'data-glass-fusion',
	tint: 'data-glass-tint'
};

/** Every attribute the glass uses on an element. */
export const GLASS_ATTRIBUTES = ['data-glass', ...Object.values(ATTRIBUTES)];

/**
 * The `data-glass-*` attributes of glass settings (missing values are `undefined`).
 * `bezel` is in px here, while the `bezel` of a mode is a fraction of the smaller side.
 */
export function glassAttributes(props: GlassProps): Record<string, string | undefined> {
	const result: Record<string, string | undefined> = { 'data-glass': props.mode ?? 'blur' };
	for (const key of Object.keys(ATTRIBUTES) as Array<keyof GlassSettings>) {
		const value = props[key];
		result[ATTRIBUTES[key]] = value == null ? undefined : String(value);
	}
	return result;
}

function merge_options(base: GlassEngineOptions, patch: GlassOptions): GlassEngineOptions {
	const { modes, ...rest } = patch;
	const result: GlassEngineOptions = { ...base, ...rest, modes: { ...base.modes } };
	if (modes) {
		for (const key of Object.keys(modes) as GlassMode[]) {
			result.modes[key] = { ...base.modes[key], ...modes[key] };
		}
	}
	return result;
}

interface Program {
	program: WebGLProgram;
	uniform: (name: string) => WebGLUniformLocation | null;
}

interface Target {
	texture: WebGLTexture;
	framebuffer: WebGLFramebuffer;
	width: number;
	height: number;
}

interface Shape {
	element: HTMLElement;
	rect: DOMRect;
	box: number[];
	a: number[];
	b: number[];
	c: number[];
	d: number[];
	blur: number;
	/** Area drawn, in GL px: x0, y0, x1, y1. */
	area: [number, number, number, number];
}

interface Clip {
	left: number;
	top: number;
	width: number;
	height: number;
	radius: number;
}

interface Measured {
	rect: DOMRect;
	style: CSSStyleDeclaration;
	radius: number;
	alpha: number;
	clip: Clip | null;
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type)!;
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		throw new Error(gl.getShaderInfoLog(shader) || 'shader');
	}
	return shader;
}

function create_program(gl: WebGLRenderingContext, fragment: string): Program {
	const program = gl.createProgram()!;
	gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
	gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
	gl.bindAttribLocation(program, 0, 'aPos');
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(gl.getProgramInfoLog(program) || 'link');
	}
	const cache = new Map<string, WebGLUniformLocation | null>();
	return {
		program,
		uniform: (name) => {
			if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name));
			return cache.get(name)!;
		}
	};
}

/** `blur(12px) saturate(140%) brightness(0.8)` as numbers. */
function parse_backdrop(value: string) {
	if (!value || value === 'none') return null;
	const result = { blur: 0, saturate: 1, brightness: 1 };
	const number = (v: string) => (v.trim().endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
	for (const [, fn, argument] of value.matchAll(/([a-z-]+)\(([^)]*)\)/gi)) {
		if (fn === 'blur') result.blur = parseFloat(argument) || 0;
		else if (fn === 'saturate') result.saturate = number(argument);
		else if (fn === 'brightness') result.brightness = number(argument);
	}
	return result;
}

type Backdrop = NonNullable<ReturnType<typeof parse_backdrop>>;

/**
 * Over the game the page is transparent, and the NUI browser draws a CSS `backdrop-filter` as an
 * opaque black area (the element's layer grown by the blur radius) instead of a blur. While the
 * engine replaces them, every `backdrop-filter` of the page is turned off by this sheet; the scan
 * reads their values with the sheet disabled.
 */
const TAKEOVER_CSS =
	'html.lg-backdrop *,html.lg-backdrop *::before,html.lg-backdrop *::after' +
	'{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}';

const read_backdrop = (style: CSSStyleDeclaration) =>
	style.getPropertyValue('backdrop-filter') || style.getPropertyValue('-webkit-backdrop-filter');

const number_or = (value: string | undefined, fallback: number) => {
	if (value == null || value === '') return fallback;
	const n = parseFloat(value);
	return Number.isFinite(n) ? n : fallback;
};

/**
 * One full-page WebGL canvas that draws every glass element. Use the shared one through the
 * `glass` action, `<Glass>` or `startGlass()`; create one yourself only for a custom setup.
 */
export class GlassEngine {
	readonly canvas: HTMLCanvasElement;
	options: GlassEngineOptions;
	dpr = 1;

	#gl: WebGLRenderingContext | null = null;
	#ready = false;
	#is_game = false;
	#source_texture: WebGLTexture | null = null;
	#source_dirty = true;
	#last_key = '';
	#was_empty = false;
	#frame = 0;
	#scan_timer = 0;
	#page_changed = true;
	#observer: MutationObserver | null = null;
	#last_time = 0;
	#backdrop_elements: Array<{ element: HTMLElement; filter: Backdrop }> = [];
	/** Turns the CSS `backdrop-filter` off while the engine draws it (see `#take_over`). */
	#takeover: HTMLStyleElement | null = null;
	#frame_callbacks = new Set<(time: number) => void>();

	#flag_program!: Program;
	#mask_program!: Program;
	#pull_program!: Program;
	#push_program!: Program;
	#read_program!: Program;
	#copy_program!: Program;
	#down_program!: Program;
	#blur_program!: Program;
	#final_program!: Program;

	#flag: Target | null = null;
	#probe_target: Target | null = null;
	#frames: [Target, Target] | null = null;
	#frame_index = 0;
	#has_frame = false;
	#low: {
		scale: number;
		history: [Target, Target];
		b: Target;
		c: Target;
		/** Masked mode: coarser premultiplied levels (index 0 unused) and their filled versions. */
		levels?: Target[];
		fills?: Target[];
	} | null = null;
	#history_masked = false;
	/** Does the game image contain the page (GTA V Enhanced)? null: not checked yet. */
	#ui_in_frame: boolean | null = null;
	#mark_frames = 0;
	#read_target: Target | null = null;
	#read_pixels = new Uint8Array(4);
	#history_index = 0;
	#history_valid = false;

	#good_frame = false;
	#black_since = 0;
	#last_rehook = 0;
	#last_probe = 0;
	#flag_pixels = new Uint8Array(4);
	#probe_pixels = new Uint8Array(PROBE_W * PROBE_H * 4);

	#uniforms = {
		box: new Float32Array(MAX_SHAPES * 4),
		a: new Float32Array(MAX_SHAPES * 4),
		b: new Float32Array(MAX_SHAPES * 4),
		c: new Float32Array(MAX_SHAPES * 4),
		d: new Float32Array(MAX_SHAPES * 4)
	};
	#light = { x: 0, y: 0 };
	#light_target = { x: 0, y: 0 };

	constructor(options: GlassOptions = {}) {
		this.options = merge_options(DEFAULTS, options);
		if (this.options.source == null && isFiveM) this.options.source = 'game';
		if (isFiveM) document.documentElement.classList.add('lg-fivem');

		this.#light = { x: innerWidth * 0.3, y: innerHeight * 0.2 };
		this.#light_target = { ...this.#light };

		const canvas = (this.canvas = document.createElement('canvas'));
		canvas.setAttribute('aria-hidden', 'true');
		canvas.setAttribute('data-liquid-glass', '');
		Object.assign(canvas.style, {
			position: 'fixed',
			left: '0',
			top: '0',
			width: '100%',
			height: '100%',
			display: 'block',
			pointerEvents: 'none',
			zIndex: String(this.options.zIndex)
		});
		document.body.prepend(canvas);

		addEventListener('pointermove', this.#on_move, { passive: true });
		addEventListener('resize', this.#on_resize);
		canvas.addEventListener('webglcontextlost', this.#on_lost);
		canvas.addEventListener('webglcontextrestored', this.#on_restored);
		// the page is searched for `backdrop-filter` again only after it changed
		if (typeof MutationObserver === 'function') {
			this.#observer = new MutationObserver(() => (this.#page_changed = true));
			this.#observer.observe(document.body, {
				subtree: true,
				childList: true,
				attributes: true,
				attributeFilter: ['class', 'style']
			});
		}

		this.#setup_gl();
		this.#on_resize();
		this.#take_over();
		this.#scan();
		this.#scan_timer = window.setInterval(this.#scan, this.options.scanInterval);
		this.#frame = requestAnimationFrame(this.#loop);
	}

	/** WebGL is available and set up: otherwise `<html>` has the `lg-fallback` class. */
	get supported(): boolean {
		return this.#ready;
	}

	/** Changes settings (`modes` is merged deeply). */
	set(options: GlassOptions): this {
		const previous_source = this.options.source;
		this.options = merge_options(this.options, options);
		if ('source' in options && options.source !== previous_source && this.#ready) {
			this.#setup_source();
		}
		if ('autoBackdrop' in options || 'source' in options) {
			this.#take_over();
			this.#page_changed = true;
			this.#scan();
		}
		this.#last_key = '';
		return this;
	}

	/** Call it after drawing into the source canvas or image. */
	invalidate(): void {
		this.#source_dirty = true;
	}

	/** Reads the elements again (after an inline style change, for example). */
	refresh(): void {
		this.#page_changed = true;
		this.#scan();
		this.#last_key = '';
	}

	/** Moves the light (CSS px). */
	setLight(x: number, y: number): void {
		this.#light_target.x = x;
		this.#light_target.y = y;
	}

	/** Runs `callback` just before each frame of glass is drawn. Returns a function that removes it. */
	onFrame(callback: (time: number) => void): () => void {
		this.#frame_callbacks.add(callback);
		return () => this.#frame_callbacks.delete(callback);
	}

	destroy(): void {
		cancelAnimationFrame(this.#frame);
		clearInterval(this.#scan_timer);
		this.#observer?.disconnect();
		removeEventListener('pointermove', this.#on_move);
		removeEventListener('resize', this.#on_resize);
		this.#gl?.getExtension('WEBGL_lose_context')?.loseContext();
		this.canvas.remove();
		this.#takeover?.remove();
		this.#takeover = null;
		document.documentElement.classList.remove('lg-backdrop');
		this.#ready = false;
		this.#frame_callbacks.clear();
		document.documentElement.classList.remove('lg-active', 'lg-waiting', 'lg-fallback');
	}

	#loop = (time: number) => {
		this.#frame_callbacks.forEach((callback) => callback(time));
		this.render(time);
		this.#frame = requestAnimationFrame(this.#loop);
	};

	#on_move = (event: PointerEvent) => {
		if (!this.options.followPointer) return;
		this.#light_target.x = event.clientX;
		this.#light_target.y = event.clientY;
	};

	#on_resize = () => {
		this.dpr = Math.min(devicePixelRatio || 1, this.options.maxDpr);
		this.canvas.width = Math.max(1, Math.round(innerWidth * this.dpr));
		this.canvas.height = Math.max(1, Math.round(innerHeight * this.dpr));
		this.#last_key = '';
	};

	#on_lost = (event: Event) => {
		event.preventDefault();
		this.#ready = false;
	};

	#on_restored = () => this.#setup_gl();

	/**
	 * Turns the page's CSS `backdrop-filter` off while the engine draws them over the game image
	 * (they would show as black areas there), and back on otherwise.
	 */
	#take_over() {
		// over the game a CSS backdrop-filter never blurs anything: off even if WebGL failed
		const on = this.options.autoBackdrop && this.options.source === 'game';
		document.documentElement.classList.toggle('lg-backdrop', on);
		if (on && !this.#takeover) {
			const style = (this.#takeover = document.createElement('style'));
			style.setAttribute('data-liquid-glass', '');
			style.textContent = TAKEOVER_CSS;
			document.head.append(style);
		}
	}

	/** Finds the elements with a CSS `backdrop-filter` and reads their values. */
	#scan = () => {
		if (!this.options.autoBackdrop) {
			this.#backdrop_elements = [];
			return;
		}
		if (!this.#page_changed) return;
		this.#page_changed = false;
		const found: Array<{ element: HTMLElement; filter: Backdrop }> = [];
		// the values as the page's CSS sets them, not as the takeover sheet turns them off
		const sheet = this.#takeover?.sheet;
		if (sheet) sheet.disabled = true;
		try {
			for (const element of document.body.getElementsByTagName('*')) {
				if (
					!(element instanceof HTMLElement) ||
					element === this.canvas ||
					element.hasAttribute('data-glass')
				) {
					continue;
				}
				const filter = parse_backdrop(read_backdrop(getComputedStyle(element)));
				if (filter) found.push({ element, filter });
			}
		} finally {
			if (sheet) sheet.disabled = false;
		}
		this.#backdrop_elements = found;
	};

	#fail(error: unknown) {
		// eslint-disable-next-line no-console -- the page falls back to plain CSS
		console.error('[sveltefx glass]', error);
		this.#ready = false;
		this.canvas.style.display = 'none';
		document.documentElement.classList.add('lg-fallback');
		document.documentElement.classList.remove('lg-active');
	}

	#setup_gl() {
		const gl =
			this.#gl ??
			this.canvas.getContext('webgl', {
				alpha: true,
				premultipliedAlpha: true,
				antialias: false,
				depth: false,
				stencil: false
			});
		this.#gl = gl;
		if (!gl) return this.#fail(new Error('WebGL is not available'));

		try {
			this.#flag_program = create_program(gl, FLAG);
			this.#copy_program = create_program(gl, COPY);
			this.#down_program = create_program(gl, DOWN);
			this.#blur_program = create_program(gl, BLUR);
			this.#final_program = create_program(gl, FINAL);
			this.#mask_program = create_program(gl, DOWN_MASK);
			this.#pull_program = create_program(gl, PULL);
			this.#push_program = create_program(gl, PUSH);
			this.#read_program = create_program(gl, READ);

			gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
			gl.enableVertexAttribArray(0);
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			gl.clearColor(0, 0, 0, 0);

			this.#source_texture = null;
			this.#flag = this.#probe_target = this.#frames = this.#low = null;
			this.#has_frame = this.#history_valid = this.#good_frame = false;
			this.#flag = this.#create_target(1, 1);
			this.#read_target = this.#create_target(1, 1);
			this.#probe_target = this.#create_target(PROBE_W, PROBE_H);
			this.#setup_source();
			this.#ready = true;
			this.#last_key = '';
			this.canvas.style.display = 'block';
			document.documentElement.classList.add('lg-active');
			document.documentElement.classList.remove('lg-fallback');
		} catch (error) {
			this.#fail(error);
		}
	}

	#setup_source() {
		const gl = this.#gl!;
		const source = this.options.source;
		if (this.#source_texture) gl.deleteTexture(this.#source_texture);
		const texture = (this.#source_texture = gl.createTexture());
		gl.bindTexture(gl.TEXTURE_2D, texture);

		this.#is_game = source === 'game';
		if (this.#is_game) {
			// What CfxTexture (@citizenfx/three) does: a 1x1 RGB NEAREST texture, then the WRAP_T
			// sequence CLAMP -> MIRRORED -> REPEAT that FiveM recognizes to bind the game image to it.
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
			gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
			gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
		} else {
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.RGBA,
				1,
				1,
				0,
				gl.RGBA,
				gl.UNSIGNED_BYTE,
				new Uint8Array(4)
			);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			this.#source_dirty = true;
			this.#good_frame = true;
			if (source instanceof HTMLImageElement && !source.complete) {
				source.addEventListener('load', () => this.invalidate(), { once: true });
			}
		}
	}

	#create_target(width: number, height: number): Target {
		const gl = this.#gl!;
		const texture = gl.createTexture()!;
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		const framebuffer = gl.createFramebuffer()!;
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
		return { texture, framebuffer, width, height };
	}

	#delete_target(target: Target | null | undefined) {
		if (!target || !this.#gl) return;
		this.#gl.deleteTexture(target.texture);
		this.#gl.deleteFramebuffer(target.framebuffer);
	}

	/** Box, corners, combined opacity and clip by a parent of an element; null when invisible. */
	#measure(element: HTMLElement): Measured | null {
		const rect = element.getBoundingClientRect();
		if (
			rect.width < 1 ||
			rect.height < 1 ||
			rect.bottom < 0 ||
			rect.right < 0 ||
			rect.top > innerHeight ||
			rect.left > innerWidth
		) {
			return null;
		}
		const style = getComputedStyle(element);
		if (style.visibility === 'hidden') return null;

		let alpha = 1;
		let clip_element: HTMLElement | null = null;
		let clip_style: CSSStyleDeclaration | null = null;
		for (let node: HTMLElement | null = element; node; node = node.parentElement) {
			const node_style = node === element ? style : getComputedStyle(node);
			alpha *= parseFloat(node_style.opacity);
			if (
				!clip_element &&
				node !== element &&
				node !== document.body &&
				node !== document.documentElement &&
				(node_style.overflowX !== 'visible' || node_style.overflowY !== 'visible')
			) {
				clip_element = node;
				clip_style = node_style;
			}
		}
		if (alpha < 0.002) return null;

		const scale = element.offsetWidth ? rect.width / element.offsetWidth : 1;
		const raw = style.borderTopLeftRadius;
		let radius = raw.endsWith('%')
			? (parseFloat(raw) / 100) * Math.min(element.offsetWidth, element.offsetHeight)
			: parseFloat(raw) || 0;
		radius = Math.min(radius * scale, rect.width / 2, rect.height / 2);

		// Clipped by the closest parent with an overflow (its inner box, without borders)
		let clip: Clip | null = null;
		if (clip_element && clip_style) {
			const clip_rect = clip_element.getBoundingClientRect();
			const sx = clip_element.offsetWidth ? clip_rect.width / clip_element.offsetWidth : 1;
			const sy = clip_element.offsetHeight ? clip_rect.height / clip_element.offsetHeight : 1;
			clip = {
				left: clip_rect.left + clip_element.clientLeft * sx,
				top: clip_rect.top + clip_element.clientTop * sy,
				width: clip_element.clientWidth * sx,
				height: clip_element.clientHeight * sy,
				radius:
					Math.max(0, (parseFloat(clip_style.borderTopLeftRadius) || 0) - clip_element.clientLeft) *
					sx
			};
			if (
				clip.width < 1 ||
				clip.height < 1 ||
				rect.right <= clip.left ||
				rect.left >= clip.left + clip.width ||
				rect.bottom <= clip.top ||
				rect.top >= clip.top + clip.height
			) {
				return null;
			}
		}
		return { rect, style, radius, alpha, clip };
	}

	#collect(): { list: Shape[]; max_blur: number } {
		const options = this.options;
		const dpr = this.dpr;
		const canvas_height = this.canvas.height;
		const list: Shape[] = [];
		let max_blur = 0;

		const add = (
			element: HTMLElement,
			measured: Measured,
			settings: GlassSettings,
			bezel: number
		) => {
			const { rect, clip } = measured;
			const cx = (rect.left + rect.width / 2) * dpr;
			const cy = canvas_height - (rect.top + rect.height / 2) * dpr;
			const hw = (rect.width / 2) * dpr;
			const hh = (rect.height / 2) * dpr;
			const d = clip
				? [
						(clip.left + clip.width / 2) * dpr,
						canvas_height - (clip.top + clip.height / 2) * dpr,
						(clip.width / 2) * dpr,
						(clip.height / 2) * dpr
					]
				: [0, 0, 1e5, 1e5];
			const margin = ((settings.shadow > 0 ? 60 : 4) + settings.fusion) * dpr;
			let area: Shape['area'] = [
				cx - hw - margin,
				cy - hh - margin,
				cx + hw + margin,
				cy + hh + margin
			];
			if (clip) {
				area = [
					Math.max(area[0], d[0] - d[2]),
					Math.max(area[1], d[1] - d[3]),
					Math.min(area[2], d[0] + d[2]),
					Math.min(area[3], d[1] + d[3])
				];
			}
			max_blur = Math.max(max_blur, settings.blur);
			list.push({
				element,
				rect,
				box: [cx, cy, hw, hh],
				a: [measured.radius * dpr, bezel * dpr, settings.blur, measured.alpha],
				b: [settings.refraction, settings.light, settings.shadow, settings.saturation],
				c: [settings.brightness, settings.tint, settings.fusion * dpr, (clip?.radius ?? 0) * dpr],
				d,
				blur: settings.blur,
				area
			});
		};

		// 1. data-glass elements
		for (const element of document.querySelectorAll<HTMLElement>(options.selector)) {
			if (list.length >= MAX_SHAPES) break;
			const measured = this.#measure(element);
			if (!measured) continue;
			const data = element.dataset;
			const mode: GlassMode =
				data.glass === 'liquid' || data.glass === 'lens' ? data.glass : 'blur';
			const base = options.modes[mode];
			const settings: GlassSettings = {
				blur: number_or(data.glassBlur, base.blur),
				refraction: number_or(data.glassRefraction, base.refraction),
				bezel: base.bezel,
				light: number_or(data.glassLight, base.light),
				shadow: number_or(data.glassShadow, base.shadow),
				saturation: number_or(data.glassSaturation, base.saturation),
				brightness: number_or(data.glassBrightness, base.brightness),
				fusion: number_or(data.glassFusion, base.fusion),
				tint: number_or(data.glassTint, base.tint)
			};
			const smaller = Math.min(measured.rect.width, measured.rect.height);
			const bezel = data.glassBezel
				? number_or(data.glassBezel, 0)
				: mode === 'lens'
					? smaller / 2
					: Math.min(smaller * base.bezel, options.maxBezel);
			add(element, measured, settings, bezel);
		}

		// 2. CSS backdrop-filter, replaced
		for (const { element, filter } of this.#backdrop_elements) {
			if (list.length >= MAX_SHAPES) break;
			if (!element.isConnected) continue;
			const measured = this.#measure(element);
			if (!measured) continue;
			add(
				element,
				measured,
				{
					...options.modes.blur,
					blur: filter.blur,
					saturation: filter.saturate,
					brightness: filter.brightness,
					shadow: 0,
					fusion: 0,
					tint: 0
				},
				1
			);
		}

		// Share of blur of each element, relative to the strongest blur computed
		for (const shape of list) shape.a[2] = max_blur > 0 ? shape.blur / max_blur : 0;
		return { list, max_blur };
	}

	#draw(target: Target | null, width: number, height: number) {
		const gl = this.#gl!;
		gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
		gl.viewport(0, 0, width, height);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}

	#bind(unit: number, texture: WebGLTexture | null) {
		const gl = this.#gl!;
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, texture);
	}

	#clear_screen() {
		const gl = this.#gl!;
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, this.canvas.width, this.canvas.height);
		gl.clear(gl.COLOR_BUFFER_BIT);
	}

	#set_waiting(state: boolean) {
		document.documentElement.classList.toggle('lg-waiting', state);
	}

	/** Copies the game image, keeping the last good one when it turns black. */
	#copy_game_frame(width: number, height: number): WebGLTexture {
		const gl = this.#gl!;
		const options = this.options;
		const flip = [options.flipX ? 1 : 0, options.flipY ? 1 : 0] as const;

		gl.useProgram(this.#flag_program.program);
		this.#bind(0, this.#source_texture);
		gl.uniform1i(this.#flag_program.uniform('uSrc'), 0);
		gl.uniform2f(this.#flag_program.uniform('uFlip'), flip[0], flip[1]);
		this.#draw(this.#flag, 1, 1);

		if (!this.#frames || this.#frames[0].width !== width || this.#frames[0].height !== height) {
			this.#delete_target(this.#frames?.[0]);
			this.#delete_target(this.#frames?.[1]);
			this.#frames = [this.#create_target(width, height), this.#create_target(width, height)];
			this.#has_frame = false;
		}
		const previous = this.#frames[this.#frame_index];
		const next = this.#frames[1 - this.#frame_index];
		const copy = this.#copy_program;
		gl.useProgram(copy.program);
		this.#bind(0, this.#source_texture);
		this.#bind(1, previous.texture);
		this.#bind(2, this.#flag!.texture);
		gl.uniform1i(copy.uniform('uSrc'), 0);
		gl.uniform1i(copy.uniform('uPrev'), 1);
		gl.uniform1i(copy.uniform('uFlag'), 2);
		gl.uniform2f(copy.uniform('uFlip'), flip[0], flip[1]);
		gl.uniform1f(copy.uniform('uHasPrev'), this.#has_frame ? 1 : 0);
		this.#draw(next, width, height);
		this.#frame_index = 1 - this.#frame_index;
		this.#has_frame = true;
		return next.texture;
	}

	/** Brightness probes: black game image, and `data-glass-backdrop="bright|dark"`. */
	#probe(base: WebGLTexture, list: Shape[], now: number) {
		const gl = this.#gl!;
		const options = this.options;

		let black = false;
		if (this.#is_game) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.#flag!.framebuffer);
			gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.#flag_pixels);
			black = this.#flag_pixels[0] < 3;
			if (!black) {
				this.#good_frame = true;
				this.#black_since = 0;
			} else {
				if (!this.#black_since) this.#black_since = now;
				// black for too long: hook the game image again
				if (
					now - this.#black_since > options.rehookAfter &&
					now - this.#last_rehook > options.rehookAfter
				) {
					this.#last_rehook = now;
					this.#setup_source();
				}
			}
		}
		if (black || list.length === 0) return;

		const down = this.#down_program;
		gl.useProgram(down.program);
		this.#bind(0, base);
		this.#bind(1, base);
		gl.uniform1i(down.uniform('uSrc'), 0);
		gl.uniform1i(down.uniform('uPrev'), 1);
		gl.uniform2f(down.uniform('uTexel'), 0.25 / PROBE_W, 0.25 / PROBE_H);
		gl.uniform1f(down.uniform('uWeight'), 1);
		this.#draw(this.#probe_target, PROBE_W, PROBE_H);
		gl.readPixels(0, 0, PROBE_W, PROBE_H, gl.RGBA, gl.UNSIGNED_BYTE, this.#probe_pixels);

		const pixels = this.#probe_pixels;
		for (const shape of list) {
			const x0 = Math.max(0, Math.floor((shape.rect.left / innerWidth) * PROBE_W));
			const x1 = Math.min(PROBE_W - 1, Math.floor((shape.rect.right / innerWidth) * PROBE_W));
			const y0 = Math.max(0, Math.floor((shape.rect.top / innerHeight) * PROBE_H));
			const y1 = Math.min(PROBE_H - 1, Math.floor((shape.rect.bottom / innerHeight) * PROBE_H));
			let sum = 0;
			let n = 0;
			for (let y = y0; y <= y1; y++) {
				const row = (PROBE_H - 1 - y) * PROBE_W; // readPixels: row 0 is the bottom of the screen
				for (let x = x0; x <= x1; x++) {
					const i = (row + x) * 4;
					sum += (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
					n++;
				}
			}
			if (!n) continue;
			const luminance = sum / n;
			const current = shape.element.getAttribute('data-glass-backdrop');
			const next =
				luminance > options.toneBright
					? 'bright'
					: luminance < options.toneDark
						? 'dark'
						: current || 'dark';
			if (next !== current) shape.element.setAttribute('data-glass-backdrop', next);
		}
	}

	/** Draws one frame (called on every animation frame). */
	render(now: number = performance.now()): void {
		if (!this.#ready || document.hidden) return;
		const gl = this.#gl!;
		const options = this.options;
		const W = this.canvas.width;
		const H = this.canvas.height;
		const opaque = options.drawBackground ?? !this.#is_game;
		const dt = this.#last_time ? Math.min(100, Math.max(1, now - this.#last_time)) : 16.7;
		this.#last_time = now;

		this.#light.x += (this.#light_target.x - this.#light.x) * 0.15;
		this.#light.y += (this.#light_target.y - this.#light.y) * 0.15;

		const { list, max_blur } = this.#collect();

		// Nothing to show (UI hidden or no source): clear once, then wait
		if ((!opaque && list.length === 0) || (!this.#is_game && !options.source)) {
			if (!this.#was_empty) this.#clear_screen();
			this.#was_empty = true;
			this.#history_valid = false;
			this.#set_waiting(false);
			return;
		}
		this.#was_empty = false;

		// Fixed source and nothing moved: no GPU work
		if (!this.#is_game) {
			const key =
				`${W},${H},${this.#light.x.toFixed(1)},${this.#light.y.toFixed(1)},${options.ior},${options.dispersion},${options.tintColor.join()}|` +
				list
					.map((s) => [...s.box, ...s.a, ...s.b, ...s.c, ...s.d].map((v) => v.toFixed(2)).join())
					.join(';');
			if (!this.#source_dirty && key === this.#last_key) return;
			this.#last_key = key;
		}

		// 1. Base image
		let base: WebGLTexture;
		if (this.#is_game) {
			base = this.#copy_game_frame(W, H);
		} else {
			this.#bind(0, this.#source_texture);
			if (this.#source_dirty && options.source && options.source !== 'game') {
				gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
				gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, options.source);
				gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
				this.#source_dirty = false;
			}
			base = this.#source_texture!;
		}

		// 2. Probes (more often while the game image has not arrived yet)
		const interval = this.#is_game && !this.#good_frame ? 50 : options.toneInterval;
		if (now - this.#last_probe >= interval) {
			this.#last_probe = now;
			this.#probe(base, list, now);
		}
		if (this.#is_game && !this.#good_frame) {
			// No game image yet (loading, not hooked): no black glass
			this.#clear_screen();
			this.#set_waiting(true);
			return;
		}
		this.#set_waiting(false);

		// Shapes as uniforms (the masked downscale needs them too)
		const u = this.#uniforms;
		u.box.fill(0);
		list.forEach((shape, i) => {
			u.box.set(shape.box, i * 4);
			u.a.set(shape.a, i * 4);
			u.b.set(shape.b, i * 4);
			u.c.set(shape.c, i * 4);
			u.d.set(shape.d, i * 4);
		});

		// Does the game image contain the page (GTA V Enhanced)? Checked once with a marker pixel
		const detecting = this.#is_game && options.excludeUi === 'auto' && this.#ui_in_frame === null;
		if (detecting) this.#check_marker(W, H);
		const masked =
			this.#is_game &&
			(options.excludeUi === true || (options.excludeUi === 'auto' && this.#ui_in_frame !== false));

		// 3. Blur: downscale smoothed over time, then 2 x (horizontal + vertical)
		const sigma = max_blur * this.dpr;
		const has_blur = sigma > 0.5;
		let src_texture: WebGLTexture = base;
		let blur_texture: WebGLTexture = base;
		if (has_blur || masked) {
			const scale = Math.max(1, Math.min(8, Math.floor(sigma / 3)));
			const w = Math.max(1, Math.ceil(W / scale));
			const h = Math.max(1, Math.ceil(H / scale));
			if (
				!this.#low ||
				this.#low.scale !== scale ||
				this.#low.b.width !== w ||
				this.#low.b.height !== h
			) {
				if (this.#low) {
					for (const target of [
						this.#low.history[0],
						this.#low.history[1],
						this.#low.b,
						this.#low.c,
						...(this.#low.levels ?? []),
						...(this.#low.fills ?? [])
					]) {
						this.#delete_target(target);
					}
				}
				this.#low = {
					scale,
					history: [this.#create_target(w, h), this.#create_target(w, h)],
					b: this.#create_target(w, h),
					c: this.#create_target(w, h)
				};
				this.#history_valid = false;
			}
			const low = this.#low;
			if (masked !== this.#history_masked) {
				// premultiplied history (masked) and plain history do not mix
				this.#history_masked = masked;
				this.#history_valid = false;
			}
			const weight =
				this.#is_game && this.#history_valid
					? 1 - Math.pow(1 - Math.min(1, Math.max(0.01, options.temporal)), dt / 16.67)
					: 1;
			const previous = low.history[this.#history_index];
			const next = low.history[1 - this.#history_index];
			const down = masked ? this.#mask_program : this.#down_program;
			gl.useProgram(down.program);
			this.#bind(0, base);
			this.#bind(1, previous.texture);
			gl.uniform1i(down.uniform('uSrc'), 0);
			gl.uniform1i(down.uniform('uPrev'), 1);
			gl.uniform2f(down.uniform('uTexel'), (scale * 0.25) / W, (scale * 0.25) / H);
			gl.uniform1f(down.uniform('uWeight'), weight);
			if (masked) {
				gl.uniform2f(down.uniform('uRes'), W, H);
				gl.uniform4fv(down.uniform('uBox[0]'), u.box);
				gl.uniform4fv(down.uniform('uA[0]'), u.a);
				gl.uniform4fv(down.uniform('uC[0]'), u.c);
				gl.uniform4fv(down.uniform('uD[0]'), u.d);
				gl.uniform1i(down.uniform('uCount'), list.length);
				// the edge of an element and its anti-aliasing stay out too
				gl.uniform1f(down.uniform('uMargin'), 3 * this.dpr + scale);
			}
			this.#draw(next, w, h);
			this.#history_index = 1 - this.#history_index;
			this.#history_valid = true;

			let from = next;
			if (masked) {
				from = this.#fill_holes(next, w, h);
				src_texture = from.texture;
				blur_texture = from.texture;
			}
			if (has_blur) {
				const blur = this.#blur_program;
				gl.useProgram(blur.program);
				gl.uniform1i(blur.uniform('uTex'), 0);
				const step = sigma / scale / Math.SQRT2 / 3;
				for (let i = 0; i < 2; i++) {
					this.#bind(0, from.texture);
					gl.uniform2f(blur.uniform('uStep'), step / w, 0);
					this.#draw(low.b, w, h);
					this.#bind(0, low.b.texture);
					gl.uniform2f(blur.uniform('uStep'), 0, step / h);
					this.#draw(low.c, w, h);
					from = low.c;
				}
				blur_texture = low.c.texture;
			}
			if (masked && has_blur) {
				// the sharp image is not the game here (it holds the page): every element takes the full blur
				for (let i = 0; i < list.length; i++) u.a[i * 4 + 2] = 1;
			}
		} else {
			this.#history_valid = false;
		}

		const final = this.#final_program;
		gl.useProgram(final.program);
		this.#bind(0, src_texture);
		this.#bind(1, blur_texture);
		gl.uniform1i(final.uniform('uSrc'), 0);
		gl.uniform1i(final.uniform('uBlurTex'), 1);
		gl.uniform2f(final.uniform('uRes'), W, H);
		gl.uniform4fv(final.uniform('uBox[0]'), u.box);
		gl.uniform4fv(final.uniform('uA[0]'), u.a);
		gl.uniform4fv(final.uniform('uB[0]'), u.b);
		gl.uniform4fv(final.uniform('uC[0]'), u.c);
		gl.uniform4fv(final.uniform('uD[0]'), u.d);
		gl.uniform1i(final.uniform('uCount'), list.length);
		gl.uniform1f(final.uniform('uIor'), options.ior);
		gl.uniform1f(final.uniform('uDisp'), options.dispersion);
		gl.uniform1f(final.uniform('uDpr'), this.dpr);
		gl.uniform1f(final.uniform('uOpaque'), opaque ? 1 : 0);
		gl.uniform1f(final.uniform('uHasBlur'), has_blur ? 1 : 0);
		gl.uniform3f(
			final.uniform('uTint'),
			options.tintColor[0],
			options.tintColor[1],
			options.tintColor[2]
		);
		gl.uniform2f(final.uniform('uLight'), this.#light.x * this.dpr, H - this.#light.y * this.dpr);

		if (opaque) {
			this.#draw(null, W, H);
		} else {
			// Transparent layer: only the area covered by glass is computed
			this.#clear_screen();
			let x0 = W;
			let y0 = H;
			let x1 = 0;
			let y1 = 0;
			for (const shape of list) {
				x0 = Math.min(x0, shape.area[0]);
				y0 = Math.min(y0, shape.area[1]);
				x1 = Math.max(x1, shape.area[2]);
				y1 = Math.max(y1, shape.area[3]);
			}
			x0 = Math.max(0, Math.floor(x0));
			y0 = Math.max(0, Math.floor(y0));
			gl.enable(gl.SCISSOR_TEST);
			gl.scissor(x0, y0, Math.max(0, Math.ceil(x1) - x0), Math.max(0, Math.ceil(y1) - y0));
			this.#draw(null, W, H);
			gl.disable(gl.SCISSOR_TEST);
		}
		if (detecting) this.#draw_marker();
		gl.activeTexture(gl.TEXTURE0);
	}

	/** Marker of the detection: 4 x 4 magenta pixels in the bottom left corner, a few frames. */
	#draw_marker() {
		const gl = this.#gl!;
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.enable(gl.SCISSOR_TEST);
		gl.scissor(0, 0, MARK_SIZE, MARK_SIZE);
		gl.clearColor(1, 0, 1, 1);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.clearColor(0, 0, 0, 0);
		gl.disable(gl.SCISSOR_TEST);
	}

	/** Reads the game image under the marker: the marker there means the page is in it. */
	#check_marker(W: number, H: number) {
		const gl = this.#gl!;
		const read = this.#read_program;
		gl.useProgram(read.program);
		this.#bind(0, this.#source_texture);
		gl.uniform1i(read.uniform('uSrc'), 0);
		gl.uniform2f(read.uniform('uAt'), MARK_SIZE / 2 / W, MARK_SIZE / 2 / H);
		this.#draw(this.#read_target, 1, 1);
		gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.#read_pixels);
		const [r, g, b] = this.#read_pixels;
		if (r > 200 && g < 60 && b > 200) this.#ui_in_frame = true;
		else if (++this.#mark_frames > MARK_FRAMES) this.#ui_in_frame = false;
	}

	/**
	 * Push-pull: the premultiplied low image (alpha = share of game pixels) is halved down to a few
	 * texels, then every level fills its holes from the coarser one. Returns the filled image.
	 */
	#fill_holes(source: Target, w: number, h: number): Target {
		const gl = this.#gl!;
		const low = this.#low!;
		if (!low.levels || !low.fills) {
			const levels: Target[] = [source];
			const fills: Target[] = [this.#create_target(w, h)];
			let lw = w;
			let lh = h;
			while (Math.max(lw, lh) > 2) {
				lw = Math.max(1, Math.ceil(lw / 2));
				lh = Math.max(1, Math.ceil(lh / 2));
				levels.push(this.#create_target(lw, lh));
				fills.push(this.#create_target(lw, lh));
			}
			// index 0 is the history target of the frame: never deleted with the pyramid
			low.levels = levels.slice(1);
			low.fills = fills;
		}
		const levels = [source, ...low.levels];
		const fills = low.fills;
		const pull = this.#pull_program;
		gl.useProgram(pull.program);
		gl.uniform1i(pull.uniform('uTex'), 0);
		for (let k = 1; k < levels.length; k++) {
			this.#bind(0, levels[k - 1].texture);
			this.#draw(levels[k], levels[k].width, levels[k].height);
		}
		const push = this.#push_program;
		gl.useProgram(push.program);
		gl.uniform1i(push.uniform('uTex'), 0);
		gl.uniform1i(push.uniform('uCoarse'), 1);
		for (let k = levels.length - 1; k >= 0; k--) {
			const coarse = k < levels.length - 1;
			this.#bind(0, levels[k].texture);
			this.#bind(1, coarse ? fills[k + 1].texture : null);
			gl.uniform1f(push.uniform('uHasCoarse'), coarse ? 1 : 0);
			this.#draw(fills[k], fills[k].width, fills[k].height);
		}
		return fills[0];
	}
}

// ---------------------------------------------------------------- shared engine

let shared: GlassEngine | null = null;
let shared_options: GlassOptions = {};
let holders = 0;

function hold(): () => void {
	holders++;
	if (!shared && typeof document !== 'undefined') shared = new GlassEngine(shared_options);
	let held = true;
	return () => {
		if (!held) return;
		held = false;
		if (--holders === 0 && shared) {
			shared.destroy();
			shared = null;
		}
	};
}

/** Engine options of the shared engine: applied now if it runs, otherwise when it starts. */
export function configureGlass(options: GlassOptions) {
	shared_options = { ...shared_options, ...options };
	shared?.set(options);
}

/** The shared engine while it runs (`setLight`, `onFrame`, `invalidate`...), otherwise null. */
export function glassEngine(): GlassEngine | null {
	return shared;
}

/**
 * Starts the shared engine and keeps it running until the returned function is called. Needed
 * only to replace the CSS `backdrop-filter` of a page that has no `glass` element: elements with
 * the `glass` action or `<Glass>` start and stop it themselves.
 */
export function startGlass(options?: GlassOptions): () => void {
	if (options) configureGlass(options);
	return hold();
}

/**
 * Draws an element as glass. The shared engine (one WebGL canvas for the page) starts with the
 * first glass element and stops with the last.
 *
 * ```svelte
 * <div use:glass>frosted</div>
 * <div use:glass={{ mode: 'liquid' }}>liquid glass</div>
 * <div use:glass={{ mode: 'lens', blur: 0 }}></div>
 * ```
 */
export function glass(
	node: HTMLElement,
	props?: GlassProps
): { update(props?: GlassProps): void; destroy(): void } {
	const apply = (next: GlassProps = {}) => {
		for (const [name, value] of Object.entries(glassAttributes(next))) {
			if (value == null) node.removeAttribute(name);
			else node.setAttribute(name, value);
		}
	};
	apply(props);
	const release = hold();
	return {
		update: apply,
		destroy() {
			release();
			for (const name of GLASS_ATTRIBUTES) node.removeAttribute(name);
			node.removeAttribute('data-glass-backdrop');
		}
	};
}
