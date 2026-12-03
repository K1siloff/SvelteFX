fx_version "cerulean"
game "gta5"

name "sveltefx-phone"
description "SvelteFX example: a phone with messages, a bank app and settings (router, KeepAlive, Portal, optimistic updates)"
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
