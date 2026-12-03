-- SvelteFX kit example (FiveM GTA V Enhanced, Lua 5.5).
-- No global is assigned here: every global is read-only.
global<const> *

local SLOTS <const> = 2000
local ITEMS <const> = { "Bread", "Water", "Bandage", "Lockpick", "Phone", "Radio", "Repair kit", "Fuel can" }
local SHOP <const> = {
    { id = "bread", label = "Bread", price = 5 },
    { id = "water", label = "Water", price = 3 },
    { id = "bandage", label = "Bandage", price = 40 },
    { id = "lockpick", label = "Lockpick", price = 250 },
}

local visible = false
local money = 500
local inventory = {}
for slot = 1, SLOTS do
    inventory[slot] = { slot = slot - 1, name = ITEMS[(slot - 1) % #ITEMS + 1], count = (slot * 7) % 13 }
end

-- Settings persisted by the page in the resource KVP (`kvpStorage(bridge)` + `createState`).
SvelteFX.enableStorage()

local function notify(message, kind)
    SvelteFX.send("notify", { message = message, type = kind or "info" })
end

SvelteFX.onReady(function()
    SvelteFX.send("inventory:set", inventory)
    SvelteFX.send("money", money)
end)

SvelteFX.register("shop:list", function()
    return SHOP
end)

SvelteFX.register("shop:buy", function(data)
    local item
    for i = 1, #SHOP do
        if SHOP[i].id == data.id then item = SHOP[i] end
    end
    if not item then error("unknown item", 0) end
    local quantity = math.tointeger(data.quantity) or 0
    if quantity < 1 or quantity > 50 then error("quantity must be between 1 and 50", 0) end
    local total = item.price * quantity
    if total > money then error(("not enough money (%d$ needed)"):format(total), 0) end
    money = money - total
    -- One slot changed: send a patch, not the whole inventory.
    local slot = inventory[1]
    slot.count = slot.count + quantity
    SvelteFX.send("inventory:slot", { slot = slot.slot, count = slot.count })
    SvelteFX.send("money", money)
    notify(("Bought %dx %s for %d$"):format(quantity, item.label, total), "success")
    return { money = money }
end)

SvelteFX.register("player:info", function()
    local ped = PlayerPedId()
    return { name = GetPlayerName(PlayerId()), health = GetEntityHealth(ped) - 100, lua = _VERSION }
end)

SvelteFX.onClose(function()
    visible = false
end)

RegisterCommand("sfxkit", function()
    visible = not visible
    SvelteFX.setVisible(visible)
end, false)
