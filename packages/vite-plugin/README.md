# @sveltefx/vite

Vite plugin that builds a Svelte app into a page FiveM can load as `ui_page`.

```js
// vite.config.js
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { sveltefx } from '@sveltefx/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte(), sveltefx({ outDir: '../dist' })]
});
```

```lua
-- fxmanifest.lua
ui_page "dist/index.html"
files { "dist/**/*" }
```

## What it does

|                            |                                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `base: './'`               | NUI pages are served from `https://cfx-nui-<resource>/`; assets must be referenced relatively.                                    |
| Browser diagnostics        | Warnings for CSS and JavaScript the NUI Chromium lacks. See below.                                                                |
| Root-absolute URL check    | The build fails if `index.html` or a CSS file references `/something`, which would resolve outside the resource and load nothing. |
| `build.target: 'es2022'`   | Modern output for the Chromium embedded in FiveM. Override with `target`.                                                         |
| No module preload polyfill | Not needed in Chromium.                                                                                                           |
| `emptyOutDir: true`        | The output folder only contains the current build.                                                                                |

Anything you set yourself in `vite.config` wins over these defaults.

## Options

| Option         | Default    |                                                                                                                                                                                                                                                    |
| -------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outDir`       | `'dist'`   | Build output, relative to the Vite root.                                                                                                                                                                                                           |
| `target`       | `'es2022'` | Build target.                                                                                                                                                                                                                                      |
| `checkPaths`   | `true`     | Fail on root-absolute URLs.                                                                                                                                                                                                                        |
| `chromium`     | `103`      | Chromium version of the NUI browser: sets `build.cssTarget` (modern CSS such as nesting is lowered for it) and what `checkBrowser` checks against. Check yours with `navigator.userAgent` in the NUI DevTools.                                     |
| `checkBrowser` | `true`     | Warn, with file and line, about CSS and JavaScript the configured Chromium lacks, and about `backdrop-filter` when the build does not include the glass engine of `@sveltefx/kit`, which renders it over the game (CSS alone blurs nothing there). |

## Browser diagnostics

Vite's dev server runs in your desktop browser, which is newer than the Chromium inside FiveM. A page can look right there and break in game. With `checkBrowser`, the build warns on the line that uses a feature the NUI browser lacks:

```text
[sveltefx] :has() needs Chromium 105; FiveM's CEF is configured as 103
  src/App.svelte:42:3
```

Checked: `:has()`, container queries, `translate` / `scale` / `rotate` properties, `dvh` units, `linear()` easing, `color-mix()` and `oklch()` colours, `text-wrap: balance`, `subgrid`, `@starting-style`, `@scope`; in scripts `toSorted` / `toReversed`, `Object.groupBy`, `Promise.withResolvers`, `Array.fromAsync`, `URL.canParse`, `AbortSignal.any`, the View Transitions and popover APIs, `checkVisibility()`, `scrollend`. Comments are skipped. `findUnsupported(source, 'css' | 'js' | 'svelte', chromium)` runs the same check from your own tools.

During development, point `ui_page` at the Vite dev server (`ui_page "http://localhost:5173"`) or open the page in a browser, where `@sveltefx/fivem-bridge` answers with mocks.
