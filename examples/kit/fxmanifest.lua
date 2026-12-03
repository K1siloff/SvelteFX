fx_version "cerulean"
game "gta5"

name "sveltefx-kit"
description "SvelteFX example: inventory, shop menu, dialog, notifications and persisted settings with @sveltefx/kit"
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
