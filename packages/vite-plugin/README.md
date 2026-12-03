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
| Root-absolute URL check    | The build fails if `index.html` or a CSS file references `/something`, which would resolve outside the resource and load nothing. |
| `build.target: 'es2022'`   | Modern output for the Chromium embedded in FiveM. Override with `target`.                                                         |
| No module preload polyfill | Not needed in Chromium.                                                                                                           |
| `emptyOutDir: true`        | The output folder only contains the current build.                                                                                |

Anything you set yourself in `vite.config` wins over these defaults.

## Options

| Option       | Default    |                                          |
| ------------ | ---------- | ---------------------------------------- |
| `outDir`     | `'dist'`   | Build output, relative to the Vite root. |
| `target`     | `'es2022'` | Build target.                            |
| `checkPaths` | `true`     | Fail on root-absolute URLs.              |

During development, point `ui_page` at the Vite dev server (`ui_page "http://localhost:5173"`) or open the page in a browser, where `@sveltefx/fivem-bridge` answers with mocks.
