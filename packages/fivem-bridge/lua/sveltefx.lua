-- SvelteFX bridge, Lua side (client script).
-- Target: FiveM for GTA V Enhanced, Lua 5.5. Pairs with the `@sveltefx/fivem-bridge` npm package.
--
-- Add it before your own client scripts:
--   client_scripts { "sveltefx.lua", "client.lua" }
--
-- Lua 5.5: only `SvelteFX` may be assigned as a global; every other global is read-only,
-- so an accidental global assignment is a compile error.
global SvelteFX
global<const> *

local PROTOCOL <const> = 1
local READY <const> = "sfx:ready"
local CLOSE <const> = "sfx:close"
local VISIBLE <const> = "sfx:visible"

local resource <const> = GetCurrentResourceName()

local is_ready = false
local held = {} -- messages sent before the page called `sfx:ready`
local sequences = {} -- last sequence number per event name
local batch = nil -- messages queued for the next tick
local batch_index = {} -- event name -> position in `batch` (coalescing)
local ready_handlers = {}
local close_handlers = {}
local visible = false
local focus_options = { focus = true, cursor = true, keepInput = false }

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
--- Only the first resolve/reject counts.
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
        if not ok then reject(err) end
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
    reply_ok(cb, { resource = resource, protocol = PROTOCOL })
    run_all(ready_handlers, "onReady")
end)

RegisterNUICallback(CLOSE, function(_, cb)
    visible = false
    apply_focus()
    reply_ok(cb, nil)
    run_all(close_handlers, "onClose")
end)

-- Never leave the player stuck with the cursor if the resource stops while the UI has focus.
AddEventHandler("onResourceStop", function(name)
    if name == resource and visible then
        visible = false
        SetNuiFocus(false, false)
        SetNuiFocusKeepInput(false)
    end
end)
