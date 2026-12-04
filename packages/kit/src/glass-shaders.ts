// WebGL 1 shaders (GLSL ES 1.00) of the glass engine, for the Chromium of FiveM's CEF.
// From liquidglass-nui.

export const MAX_SHAPES = 16;

export const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/** 1x1: brightest of 64 points of the game image (detects a black frame). */
export const FLAG = `
precision mediump float;
uniform sampler2D uSrc;
uniform vec2 uFlip;
void main() {
  float m = 0.0;
  for (int y = 0; y < 8; y++) {
    for (int x = 0; x < 8; x++) {
      vec2 uv = (vec2(float(x), float(y)) + 0.5) / 8.0;
      vec3 c = texture2D(uSrc, mix(uv, 1.0 - uv, uFlip)).rgb;
      m = max(m, max(c.r, max(c.g, c.b)));
    }
  }
  gl_FragColor = vec4(m, m, m, 1.0);
}`;

/** Copy of the game image; keeps the previous one when the new one is black (loading, lost hook). */
export const COPY = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uPrev;
uniform sampler2D uFlag;
uniform vec2 uFlip;
uniform float uHasPrev;
void main() {
  float m = texture2D(uFlag, vec2(0.5)).r;
  vec4 cur = texture2D(uSrc, mix(vUv, 1.0 - vUv, uFlip));
  gl_FragColor = (m < 0.012 && uHasPrev > 0.5) ? texture2D(uPrev, vUv) : vec4(cur.rgb, 1.0);
}`;

/** Downscale (4 bilinear samples) mixed with the previous frame (temporal smoothing). */
export const DOWN = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uPrev;
uniform vec2 uTexel;
uniform float uWeight;
void main() {
  vec2 o = uTexel;
  vec4 c = 0.25 * (texture2D(uSrc, vUv + vec2(-o.x, -o.y)) + texture2D(uSrc, vUv + vec2(o.x, -o.y)) +
                   texture2D(uSrc, vUv + vec2(-o.x,  o.y)) + texture2D(uSrc, vUv + vec2(o.x,  o.y)));
  gl_FragColor = mix(texture2D(uPrev, vUv), c, uWeight);
}`;

/**
 * Downscale without the page's own glass: in GTA V Enhanced the game image FiveM hands to WebGL
 * already contains the NUI, so the glass would blur itself (and its dark panels) again every frame
 * until black. Pixels under a glass element (and a margin) weigh 0; the result is premultiplied by
 * the weight (alpha = share of game pixels) and mixed with the previous frame like DOWN.
 */
export const DOWN_MASK = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uPrev;
uniform vec2 uTexel;
uniform float uWeight;
uniform vec2 uRes;
uniform vec4 uBox[${MAX_SHAPES}];
uniform vec4 uA[${MAX_SHAPES}];
uniform vec4 uC[${MAX_SHAPES}];
uniform vec4 uD[${MAX_SHAPES}];
uniform int uCount;
uniform float uMargin;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float free(vec2 uv) {
  vec2 p = uv * uRes;
  for (int i = 0; i < ${MAX_SHAPES}; i++) {
    if (i >= uCount) break;
    float d = sdRoundBox(p - uBox[i].xy, uBox[i].zw, uA[i].x);
    d = max(d, sdRoundBox(p - uD[i].xy, uD[i].zw, uC[i].w));
    if (d < uMargin) return 0.0;
  }
  return 1.0;
}

vec4 tap(vec2 uv) {
  float w = free(uv);
  return vec4(texture2D(uSrc, uv).rgb * w, w);
}

void main() {
  vec2 o = uTexel;
  vec4 c = 0.25 * (tap(vUv + vec2(-o.x, -o.y)) + tap(vUv + vec2(o.x, -o.y)) +
                   tap(vUv + vec2(-o.x,  o.y)) + tap(vUv + vec2(o.x,  o.y)));
  gl_FragColor = mix(texture2D(uPrev, vUv), c, uWeight);
}`;

/** Half size of a premultiplied level: one bilinear sample between 4 texels. */
export const PULL = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
void main() {
  gl_FragColor = texture2D(uTex, vUv);
}`;

/**
 * Fills the holes of a premultiplied level from the next coarser filled one (push-pull): where the
 * game was hidden by the page, the colours of its surroundings. Output: colour, alpha = coverage.
 */
export const PUSH = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform sampler2D uCoarse;
uniform float uHasCoarse;
void main() {
  vec4 l = texture2D(uTex, vUv);
  vec4 f = uHasCoarse > 0.5 ? texture2D(uCoarse, vUv) : vec4(0.0);
  float a = l.a + (1.0 - l.a) * f.a;
  vec3 rgb = (l.rgb + (1.0 - l.a) * f.rgb * f.a) / max(a, 1e-5);
  gl_FragColor = vec4(rgb, a);
}`;

/** 1x1: one texel of the game image (the detection of the page in the game image). */
export const READ = `
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uAt;
void main() {
  gl_FragColor = vec4(texture2D(uSrc, uAt).rgb, 1.0);
}`;

/** Separable gaussian blur (13 samples). */
export const BLUR = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uStep;
void main() {
  vec4 acc = vec4(0.0);
  float sum = 0.0;
  for (int i = -6; i <= 6; i++) {
    float x = float(i);
    float w = exp(-0.5 * x * x / 9.0);
    acc += texture2D(uTex, vUv + uStep * x) * w;
    sum += w;
  }
  gl_FragColor = acc / sum;
}`;

/** Final pass: element shapes, refraction, blur, highlights, shadow. */
export const FINAL = `
precision highp float;
uniform vec2  uRes;
uniform sampler2D uSrc;
uniform sampler2D uBlurTex;
uniform vec4  uBox[${MAX_SHAPES}];  // center xy, half size zw (px, origin bottom left)
uniform vec4  uA[${MAX_SHAPES}];    // radius, bezel width, blur share, opacity
uniform vec4  uB[${MAX_SHAPES}];    // refraction, light, shadow, saturation
uniform vec4  uC[${MAX_SHAPES}];    // brightness, tint, fusion, clip radius
uniform vec4  uD[${MAX_SHAPES}];    // clip by the parent: center xy, half size zw
uniform int   uCount;
uniform float uIor, uDisp, uDpr, uOpaque, uHasBlur;
uniform vec3  uTint;
uniform vec2  uLight;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// Smooth union: two elements merge only if both allow it
float scene(vec2 p, out vec4 A, out vec4 B, out vec4 C) {
  float d = 1e5;
  A = vec4(1.0, 1.0, 0.0, 0.0);
  B = vec4(0.0);
  C = vec4(1.0, 0.0, 1e5, 0.0);
  for (int i = 0; i < ${MAX_SHAPES}; i++) {
    if (i >= uCount) break;
    float di = sdRoundBox(p - uBox[i].xy, uBox[i].zw, uA[i].x);
    di = max(di, sdRoundBox(p - uD[i].xy, uD[i].zw, uC[i].w));
    float k = max(min(uC[i].z, C.z), 1e-3);
    float h = clamp(0.5 + 0.5 * (di - d) / k, 0.0, 1.0);
    d = mix(di, d, h) - k * h * (1.0 - h);
    A = mix(uA[i], A, h);
    B = mix(uB[i], B, h);
    C = mix(uC[i], C, h);
  }
  return d;
}

float sd(vec2 p) {
  float d = 1e5;
  float kAcc = 1e5;
  for (int i = 0; i < ${MAX_SHAPES}; i++) {
    if (i >= uCount) break;
    float di = sdRoundBox(p - uBox[i].xy, uBox[i].zw, uA[i].x);
    di = max(di, sdRoundBox(p - uD[i].xy, uD[i].zw, uC[i].w));
    float k = max(min(uC[i].z, kAcc), 1e-3);
    float h = clamp(0.5 + 0.5 * (di - d) / k, 0.0, 1.0);
    d = mix(di, d, h) - k * h * (1.0 - h);
    kAcc = mix(uC[i].z, kAcc, h);
  }
  return d;
}

vec3 look(vec2 q, float bm) {
  vec2 uv = q / uRes;
  vec3 c = texture2D(uSrc, uv).rgb;
  if (uHasBlur > 0.5) c = mix(c, texture2D(uBlurTex, uv).rgb, bm);
  return c;
}

vec2 refractOffset(vec3 N, float ior, float depth) {
  vec3 T = refract(vec3(0.0, 0.0, -1.0), N, 1.0 / max(ior, 1.0));
  return T.xy / max(-T.z, 0.25) * depth;
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec4 A, B, C;
  float d = scene(p, A, B, C);

  // Drop shadow towards the bottom of the screen
  vec4 As, Bs, Cs;
  float sh = scene(p + vec2(0.0, 16.0 * uDpr), As, Bs, Cs);
  float shadow = Bs.z * As.w * (1.0 - smoothstep(-12.0 * uDpr, 40.0 * uDpr, sh));
  vec4 outside = uOpaque > 0.5
    ? vec4(texture2D(uSrc, p / uRes).rgb * (1.0 - shadow), 1.0)
    : vec4(0.0, 0.0, 0.0, shadow);

  if (d > 1.0) { gl_FragColor = outside; return; }

  // Edge normal (gradient of the distance)
  vec2 g = vec2(sd(p + vec2(1.0, 0.0)) - sd(p - vec2(1.0, 0.0)),
                sd(p + vec2(0.0, 1.0)) - sd(p - vec2(0.0, 1.0)));
  g /= max(length(g), 1e-4);

  // Convex squircle surface (profile of iOS glass)
  float bezel = max(A.y, 1.0);
  float inside = max(-d, 0.0);
  float t = clamp(1.0 - inside / bezel, 0.0, 1.0);
  float t3 = t * t * t;
  float slope = min(t3 / pow(max(1.0 - t3 * t, 1e-4), 0.75), 8.0);
  vec3 N = normalize(vec3(g * slope, 1.0));

  // Refraction (Snell), one index per channel = chromatic aberration
  float depth = B.x * uDpr;
  float bm = clamp(A.z, 0.0, 1.0);
  vec3 col = vec3(look(p + refractOffset(N, uIor - uDisp, depth), bm).r,
                  look(p + refractOffset(N, uIor,         depth), bm).g,
                  look(p + refractOffset(N, uIor + uDisp, depth), bm).b);

  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(lum), col, B.w);
  col *= C.x;
  col = mix(col, uTint, C.y);

  // Highlights (0 in blur mode)
  float light = B.y;
  float fres = pow(1.0 - clamp(N.z, 0.0, 1.0), 3.0);
  col = mix(col, vec3(1.0), fres * 0.18 * light);

  vec3 L = normalize(vec3(uLight - p, 280.0 * uDpr));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  col += pow(max(dot(N, H), 0.0), 90.0) * 0.8 * light;

  vec2 ld = normalize(uLight - p + 1e-4);
  float facing = dot(g, ld);
  float band = 1.0 - smoothstep(0.0, 1.8 * uDpr, inside);
  col += band * (0.2 + 0.8 * abs(facing)) * (facing > 0.0 ? 1.0 : 0.55) * 0.8 * light;

  float mask = clamp(0.5 - d, 0.0, 1.0) * A.w;
  gl_FragColor = mix(outside, vec4(clamp(col, 0.0, 1.0), 1.0), mask);
}`;
