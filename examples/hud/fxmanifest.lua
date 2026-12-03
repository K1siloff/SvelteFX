fx_version "cerulean"
game "gta5"

name "sveltefx-hud"
description "SvelteFX example: player HUD with status, speedometer and compass, fed by Lua at tick rate"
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
