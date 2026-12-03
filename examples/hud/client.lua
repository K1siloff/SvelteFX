-- SvelteFX HUD example (FiveM GTA V Enhanced, Lua 5.5).
-- No global is assigned here: every global is read-only.
global<const> *

-- Only the fields that changed are sent (the page merges them: `bridge.store(..., { mode: 'merge' })`),
-- and everything queued during a tick reaches the page as one SendNUIMessage (`SvelteFX.queue`).
-- The page applies it at most once per frame. Differences are queued with `coalesce = false`:
-- two of them in the same tick must both arrive, the page merges them in order.

local UNITS_KEY = "hud:units"
local shown = true -- /hud
local units = GetResourceKvpString(UNITS_KEY) == "mph" and "mph" or "kmh"

local status = {} -- last values sent, per field
local last_vehicle = nil
local last_location = nil
local max_oxygen = 0

local function round(value, step)
    return math.floor(value / step + 0.5) * step
end

--- Fields of `next` that differ from what was sent, or nil when nothing changed.
local function changes(sent, next)
    local diff = nil
    for key, value in pairs(next) do
        if sent[key] ~= value then
            diff = diff or {}
            diff[key] = value
            sent[key] = value
        end
    end
    return diff
end

local function update_status(ped, player)
    local oxygen = nil
    if IsPedSwimmingUnderWater(ped) then
        local seconds = GetPlayerUnderwaterTimeRemaining(player)
        if seconds > max_oxygen then max_oxygen = seconds end
        oxygen = max_oxygen > 0 and round(seconds / max_oxygen * 100, 1) or 0
    else
        max_oxygen = 0
        oxygen = -1 -- on the surface: the page hides the ring
    end
    local diff = changes(status, {
        health = math.max(0, GetEntityHealth(ped) - 100), -- 100 is dead for a player ped
        armour = GetPedArmour(ped),
        oxygen = oxygen,
        talking = NetworkIsPlayerTalking(player)
    })
    if diff then SvelteFX.queue("hud:status", diff, false) end
end

local function update_vehicle(ped)
    local vehicle = GetVehiclePedIsIn(ped, false)
    if vehicle == 0 then
        if last_vehicle ~= nil then
            last_vehicle = nil
            SvelteFX.queue("hud:vehicle", nil, false)
        end
        return false
    end
    local tank = GetVehicleHandlingFloat(vehicle, "CHandlingData", "fPetrolTankVolume")
    local next = {
        speed = round(GetEntitySpeed(vehicle), 0.1), -- m/s; the page converts to km/h or mph
        rpm = round(GetVehicleCurrentRpm(vehicle), 0.02),
        gear = GetVehicleCurrentGear(vehicle),
        fuel = tank > 0 and round(GetVehicleFuelLevel(vehicle) / tank * 100, 1) or -1,
        engine = round(math.max(0, GetVehicleEngineHealth(vehicle)) / 10, 1)
    }
    if last_vehicle == nil then
        -- entering a vehicle: everything, which replaces the page's `null`
        last_vehicle = {}
        changes(last_vehicle, next)
        SvelteFX.queue("hud:vehicle", next, false)
    else
        local diff = changes(last_vehicle, next)
        if diff then SvelteFX.queue("hud:vehicle", diff, false) end
    end
    return true
end

local function update_location(ped)
    local coords = GetEntityCoords(ped)
    local street, crossing = GetStreetNameAtCoord(coords.x, coords.y, coords.z)
    local zone = GetNameOfZone(coords.x, coords.y, coords.z)
    -- GTA headings turn counter-clockwise from north; a compass turns clockwise
    local heading = math.floor((360 - GetGameplayCamRot(0).z) % 360 + 0.5) % 360
    local next = {
        street = GetStreetNameFromHashKey(street),
        crossing = crossing ~= 0 and GetStreetNameFromHashKey(crossing) or "",
        zone = GetLabelText(zone),
        heading = heading
    }
    if last_location == nil then last_location = {} end
    local diff = changes(last_location, next)
    if diff then SvelteFX.queue("hud:location", diff, false) end
end

local function show(state)
    -- a HUD never takes the NUI focus: the player keeps playing
    SvelteFX.setVisible(state, { focus = false, cursor = false })
end

-- Also after the page reloads: forget what was sent, so the next updates send everything.
SvelteFX.onReady(function()
    status, last_vehicle, last_location = {}, nil, nil
    SvelteFX.send("hud:units", units)
    show(shown and not IsPauseMenuActive())
end)

RegisterCommand("hud", function()
    shown = not shown
    show(shown and not IsPauseMenuActive())
end, false)

RegisterCommand("hudunits", function()
    units = units == "kmh" and "mph" or "kmh"
    SetResourceKvp(UNITS_KEY, units)
    SvelteFX.send("hud:units", units)
end, false)

-- Vehicle: every frame while driving, four times a second on foot.
CreateThread(function()
    while true do
        Wait(update_vehicle(PlayerPedId()) and 0 or 250)
    end
end)

-- Status, location and the pause menu: five times a second is enough for the eye.
CreateThread(function()
    local paused = false
    while true do
        local ped = PlayerPedId()
        update_status(ped, PlayerId())
        update_location(ped)
        local now_paused = IsPauseMenuActive()
        if now_paused ~= paused then
            paused = now_paused
            if shown then show(not paused) end
        end
        Wait(200)
    end
end)
