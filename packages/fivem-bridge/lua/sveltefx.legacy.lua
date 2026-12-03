-- SvelteFX bridge, Lua side (client script).
-- Target: FiveM for GTA V Legacy, Lua 5.4 (`lua54 'yes'` in fxmanifest.lua). Pairs with the
-- `@sveltefx/fivem-bridge` npm package. Generated from sveltefx.lua (GTA V Enhanced, Lua 5.5)
-- by scripts/legacy-lua.mjs: do not edit.
--
-- Add it before your own client scripts:
--   client_scripts { "sveltefx.legacy.lua", "client.lua" }
--
-- Lua 5.4 has no `global` declarations: `SvelteFX` is the only global this file assigns.

local PROTOCOL <const> = 1
local READY <const> = "sfx:ready"
local CLOSE <const> = "sfx:close"
local VISIBLE <const> = "sfx:visible"
local PAGE_ERROR <const> = "sfx:error"

local resource <const> = GetCurrentResourceName()

local is_ready = false
local held = {} -- messages sent before the page called `sfx:ready`
local sequences = {} -- last sequence number per event name
local batch = nil -- messages queued for the next tick
local batch_index = {} -- event name -> position in `batch` (coalescing)
local ready_handlers = {}
local close_handlers = {}
local page_error_handlers = {}
local visible = false
local visibility_used = false -- whether this resource shows its page with setVisible
local focus_options = { focus = true, cursor = true, keepInput = false }
local storage_enabled = false

SvelteFX = { protocol = PROTOCOL, resource = resource }

local function next_seq(name)
    local seq = (sequences[name] or 0) + 1
    sequences[name] = seq
    return seq
end

local function post(message)
    if is_ready then
        SendNUIMessage(message)
    else
        held[#held + 1] = message
    end
end

local function check_name(name, fn)
    if type(name) ~= "string" or name == "" then
        error(("SvelteFX.%s: name must be a non-empty string"):format(fn), 3)
    end
end

local function check_handler(handler, fn)
    local t = type(handler)
    if t ~= "function" and not (t == "table" and handler["__cfx_functionReference"] ~= nil) then
        error(("SvelteFX.%s: handler must be a function"):format(fn), 3)
    end
end

--- Sends a message to the NUI page now (or as soon as it is ready).
---@param name string
---@param data any
function SvelteFX.send(name, data)
    check_name(name, "send")
    post({ __sfx = PROTOCOL, action = name, data = data, seq = next_seq(name) })
end

local function flush_batch()
    local messages = batch
    batch = nil
    batch_index = {}
    if messages and #messages > 0 then
        post({ __sfx = PROTOCOL, batch = messages })
    end
end

--- Queues a message for the next tick. Every queued message is delivered in a single
--- SendNUIMessage. With `coalesce` (default true) only the latest value of each name is kept,
--- which suits state that changes every frame (health, speed, coordinates...).
---@param name string
---@param data any
---@param coalesce? boolean
function SvelteFX.queue(name, data, coalesce)
    check_name(name, "queue")
    if not batch then
        batch = {}
        Citizen.SetTimeout(0, flush_batch)
    end
    local message = { action = name, data = data, seq = next_seq(name) }
    local index = coalesce ~= false and batch_index[name] or nil
    if index then
        batch[index] = message
    else
        batch[#batch + 1] = message
        batch_index[name] = #batch
    end
end

--- Sends every queued message now instead of waiting for the next tick.
function SvelteFX.flush()
    flush_batch()
end

local function reply_ok(cb, value)
    cb({ __sfx = PROTOCOL, ok = true, data = value })
end

local function reply_error(cb, err)
    cb({ __sfx = PROTOCOL, ok = false, error = tostring(err) })
end

--- Registers a NUI callback whose return value is sent back to `bridge.call()`.
--- Errors raised by the handler reject the call on the NUI side instead of leaving it pending.
---@param name string
---@param handler fun(data: any): any
function SvelteFX.register(name, handler)
    check_name(name, "register")
    check_handler(handler, "register")
    RegisterNUICallback(name, function(data, cb)
        local ok, result = pcall(handler, data)
        if ok then
            reply_ok(cb, result)
        else
            reply_error(cb, result)
        end
    end)
end

--- Registers a NUI callback that answers later: `handler(data, resolve, reject)`.
--- Only the first resolve/reject counts. The handler may answer first and keep working (as with
--- `cb` in RegisterNUICallback): an error raised after it answered is printed in F8, since the
--- page already has its answer.
---@param name string
---@param handler fun(data: any, resolve: fun(value: any), reject: fun(err: any))
function SvelteFX.registerAsync(name, handler)
    check_name(name, "registerAsync")
    check_handler(handler, "registerAsync")
    RegisterNUICallback(name, function(data, cb)
        local done = false
        local function resolve(value)
            if done then return end
            done = true
            reply_ok(cb, value)
        end
        local function reject(err)
            if done then return end
            done = true
            reply_error(cb, err)
        end
        local ok, err = pcall(handler, data, resolve, reject)
        if ok then return end
        if done then
            print(("^1[sveltefx] NUI callback %s failed after answering: %s^7"):format(name, tostring(err)))
        else
            reject(err)
        end
    end)
end

--- Runs `handler` when the page calls `bridge.ready()` (again after every page reload).
---@param handler fun()
function SvelteFX.onReady(handler)
    check_handler(handler, "onReady")
    ready_handlers[#ready_handlers + 1] = handler
    if is_ready then handler() end
end

---@return boolean
function SvelteFX.isReady()
    return is_ready
end

local function apply_focus()
    SetNuiFocus(visible and focus_options.focus, visible and focus_options.cursor)
    SetNuiFocusKeepInput(visible and focus_options.keepInput)
end

--- Shows or hides the UI (`bridge.visibility()` on the NUI side) and sets the NUI focus.
---@param state boolean
---@param options? { focus?: boolean, cursor?: boolean, keepInput?: boolean }
function SvelteFX.setVisible(state, options)
    visible = state == true
    visibility_used = true
    if options then
        if options.focus ~= nil then focus_options.focus = options.focus end
        if options.cursor ~= nil then focus_options.cursor = options.cursor end
        if options.keepInput ~= nil then focus_options.keepInput = options.keepInput end
    end
    apply_focus()
    SvelteFX.send(VISIBLE, visible)
end

---@return boolean
function SvelteFX.isVisible()
    return visible
end

--- Lets the page keep state in the client resource KVP: private to this resource, kept when the
--- player clears the NUI cache. Used by `kvpStorage(bridge)` from `@sveltefx/kit`.
--- Keys are stored as `prefix .. key` (default prefix "sfx:"); values are limited to `maxSize` bytes.
---@param options? { prefix?: string, maxSize?: integer }
function SvelteFX.enableStorage(options)
    if storage_enabled then return end
    storage_enabled = true
    local prefix <const> = options and options.prefix or "sfx:"
    local max_size <const> = options and options.maxSize or 65536

    local function key_of(data)
        local key = type(data) == "table" and data.key or nil
        if type(key) ~= "string" or key == "" or #key > 64 then
            error("storage key must be a string of 1 to 64 characters", 0)
        end
        return prefix .. key
    end

    SvelteFX.register("sfx:kvp:get", function(data)
        return GetResourceKvpString(key_of(data))
    end)
    SvelteFX.register("sfx:kvp:set", function(data)
        local key = key_of(data)
        local value = data.value
        if type(value) ~= "string" then
            error("storage value must be a string", 0)
        end
        if #value > max_size then
            error(("storage value is larger than %d bytes"):format(max_size), 0)
        end
        SetResourceKvp(key, value)
        return true
    end)
    SvelteFX.register("sfx:kvp:remove", function(data)
        DeleteResourceKvp(key_of(data))
        return true
    end)
end

--- Runs `handler` when the page closes itself (Escape key or `visibility.close()`).
---@param handler fun()
function SvelteFX.onClose(handler)
    check_handler(handler, "onClose")
    close_handlers[#close_handlers + 1] = handler
end

local function run_all(handlers, label)
    for i = 1, #handlers do
        local ok, err = pcall(handlers[i])
        if not ok then
            print(("^1[sveltefx] %s handler failed: %s^7"):format(label, tostring(err)))
        end
    end
end

RegisterNUICallback(READY, function(_, cb)
    is_ready = true
    local pending = held
    held = {}
    for i = 1, #pending do
        SendNUIMessage(pending[i])
    end
    -- A page reloaded without the resource (nui_devtools, a CEF crash) starts hidden while Lua
    -- may still hold the NUI focus: tell it whether it is shown, or the player keeps a cursor
    -- with nothing on screen to close.
    if visibility_used then SvelteFX.send(VISIBLE, visible) end
    reply_ok(cb, { resource = resource, protocol = PROTOCOL })
    run_all(ready_handlers, "onReady")
end)

RegisterNUICallback(CLOSE, function(_, cb)
    visible = false
    apply_focus()
    reply_ok(cb, nil)
    run_all(close_handlers, "onClose")
end)

--- Called with each error the page forwards (`bridge.forwardErrors()` on the NUI side), as
--- `{ kind, name, message, stack?, dropped? }`, after it is printed in the F8 console: send it to
--- a server log, for example.
---@param handler fun(error: table)
function SvelteFX.onPageError(handler)
    check_handler(handler, "onPageError")
    page_error_handlers[#page_error_handlers + 1] = handler
end

-- NUI errors are otherwise only visible in the CEF DevTools (nui_devtools): print them in F8.
RegisterNUICallback(PAGE_ERROR, function(data, cb)
    reply_ok(cb, nil)
    if type(data) ~= "table" or type(data.message) ~= "string" then
        return
    end
    local where = type(data.name) == "string" and data.name ~= "" and (" in " .. data.name) or ""
    print(("^1[sveltefx] page error (%s)%s: %s^7"):format(tostring(data.kind), where, data.message))
    if type(data.stack) == "string" and data.stack ~= "" then
        print(("^1%s^7"):format(data.stack))
    end
    if type(data.dropped) == "number" and data.dropped >= 1 then
        print(("^3[sveltefx] %d earlier page errors were not sent (limit per minute)^7"):format(math.floor(data.dropped)))
    end
    for i = 1, #page_error_handlers do
        local ok, err = pcall(page_error_handlers[i], data)
        if not ok then
            print(("^1[sveltefx] onPageError handler failed: %s^7"):format(tostring(err)))
        end
    end
end)

-- Never leave the player stuck with the cursor if the resource stops while the UI has focus.
AddEventHandler("onResourceStop", function(name)
    if name == resource and visible then
        visible = false
        SetNuiFocus(false, false)
        SetNuiFocusKeepInput(false)
    end
end)
