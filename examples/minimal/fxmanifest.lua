fx_version "cerulean"
game "gta5"

name "sveltefx-minimal"
description "SvelteFX example: Svelte NUI page talking to Lua 5.5 through @sveltefx/fivem-bridge"
license "MIT"

-- Built by `pnpm build` in ./web (Vite + @sveltefx/vite).
ui_page "dist/index.html"

files {
    "dist/**/*"
}

client_scripts {
    "lua/sveltefx.lua", -- copied from @sveltefx/fivem-bridge by the web build
    "client.lua"
}
