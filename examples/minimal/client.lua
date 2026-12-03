-- SvelteFX minimal example (FiveM GTA V Enhanced, Lua 5.5).
-- No global is assigned here: every global is read-only.
global<const> *

local visible = false

-- NUI -> Lua: answered through `bridge.call("demo:greet", { name })`.
SvelteFX.register("demo:greet", function(data)
    local name = type(data) == "table" and type(data.name) == "string" and data.name ~= "" and data.name
        or GetPlayerName(PlayerId())
    return { message = ("Hello %s, from %s"):format(name, _VERSION) }
end)

-- The page closed itself (Escape or its close button); SvelteFX already released the focus.
SvelteFX.onClose(function()
    visible = false
end)

RegisterCommand("sfxdemo", function()
    visible = not visible
    SvelteFX.setVisible(visible)
end, false)

-- HUD: only changed values are queued, and everything queued during a tick
-- reaches the page as one message (`SvelteFX.queue` batches and coalesces).
CreateThread(function()
    local last_health, last_armour, last_speed = -1, -1, -1
    while true do
        local ped = PlayerPedId()
        local health = math.max(0, GetEntityHealth(ped) - 100)
        local armour = GetPedArmour(ped)
        local speed = math.floor(GetEntitySpeed(ped) * 3.6 + 0.5)

        if health ~= last_health or armour ~= last_armour or speed ~= last_speed then
            last_health, last_armour, last_speed = health, armour, speed
            SvelteFX.queue("hud:update", { health = health, armour = armour, speed = speed })
        end

        Wait(0)
    end
end)
