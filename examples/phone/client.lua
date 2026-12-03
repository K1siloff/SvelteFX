-- SvelteFX phone example (FiveM GTA V Enhanced, Lua 5.5).
-- No global is assigned here: every global is read-only.
global<const> *

local CONTACTS <const> = {
    { id = "alex", name = "Alex", number = "555-0101" },
    { id = "sam", name = "Sam", number = "555-0102" },
    { id = "jordan", name = "Jordan", number = "555-0103" },
}
local REPLIES <const> = { "On my way.", "Sounds good!", "Call you later.", "Where are you?" }
local ACCOUNT_NUMBER <const> = "SFX-0042"

local visible = false
local next_id = 1
local threads = {} -- contact id -> messages, oldest first
local balance = 2500
local history = {} -- transactions, newest first

local function now()
    return GetCloudTimeAsInt() * 1000 -- ms since 1970, like Date.now() in the page
end

local function find_contact(field, value)
    for i = 1, #CONTACTS do
        if CONTACTS[i][field] == value then
            return CONTACTS[i]
        end
    end
    return nil
end

local function add_message(contact, from, text)
    local thread = threads[contact] or {}
    threads[contact] = thread
    local message = { id = next_id, contact = contact, from = from, text = text, time = now() }
    next_id = next_id + 1
    thread[#thread + 1] = message
    return message
end

add_message("alex", "alex", "Meet at the pier at 8?")

-- Settings saved by the page in the resource KVP.
SvelteFX.enableStorage()

SvelteFX.register("contacts:list", function()
    return CONTACTS
end)

SvelteFX.register("messages:list", function(data)
    local contact = find_contact("id", data.contact)
    if not contact then
        error("unknown contact", 0)
    end
    return threads[contact.id] or {}
end)

SvelteFX.register("messages:send", function(data)
    local contact = find_contact("id", data.contact)
    if not contact then
        error("unknown contact", 0)
    end
    local text = type(data.text) == "string" and data.text:match("^%s*(.-)%s*$") or ""
    if text == "" then
        error("empty message", 0)
    end
    if #text > 500 then
        error("message too long (500 characters at most)", 0)
    end
    local message = add_message(contact.id, "me", text)
    -- The contact answers a moment later.
    Citizen.SetTimeout(1500, function()
        SvelteFX.send("messages:new", add_message(contact.id, contact.id, REPLIES[math.random(#REPLIES)]))
    end)
    return message
end)

SvelteFX.register("bank:account", function()
    return { balance = balance, number = ACCOUNT_NUMBER, history = history }
end)

SvelteFX.register("bank:transfer", function(data)
    local contact = find_contact("number", data.to)
    if not contact then
        error(("no account for %s"):format(tostring(data.to)), 0)
    end
    local amount = math.tointeger(data.amount)
    if not amount or amount < 1 then
        error("the amount must be a whole number above 0", 0)
    end
    if amount > balance then
        error(("not enough money (%d$ available)"):format(balance), 0)
    end
    balance = balance - amount
    local transaction = { id = next_id, label = "Transfer to " .. contact.name, amount = -amount, time = now() }
    next_id = next_id + 1
    table.insert(history, 1, transaction)
    return { balance = balance, transaction = transaction }
end)

SvelteFX.onClose(function()
    visible = false
end)

-- /phone toggles the phone; /phone bank (or messages, settings) opens it on that app.
RegisterCommand("phone", function(_, args)
    local app = args[1]
    if app then
        SvelteFX.send("router:navigate", "/" .. app)
        visible = true
    else
        visible = not visible
    end
    SvelteFX.setVisible(visible)
end, false)
RegisterKeyMapping("phone", "Open the phone", "keyboard", "F1")
