"""Lua side of benchmarks/nui/overhead.mjs: cost per message of sveltefx.lua on Lua 5.5 (lupa).

SendNUIMessage is an empty Lua function here, so only the Lua work around it is timed. Prints JSON.
Requires: pip install "lupa>=2.5".
"""

import json
import pathlib

from lupa import lua55

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = (ROOT / "packages" / "fivem-bridge" / "lua" / "sveltefx.lua").read_text(encoding="utf-8")
N = 400_000
FIELDS = 8


def runtime():
    lua = lua55.LuaRuntime(unpack_returned_tuples=True)
    lua.execute(
        """
        SENT = 0
        TIMERS = {}
        CALLBACKS = {}
        GetCurrentResourceName = function() return "demo" end
        SendNUIMessage = function(message) SENT = SENT + 1 end
        RegisterNUICallback = function(name, fn) CALLBACKS[name] = fn end
        AddEventHandler = function() end
        SetNuiFocus = function() end
        SetNuiFocusKeepInput = function() end
        Citizen = { SetTimeout = function(ms, fn) TIMERS[#TIMERS + 1] = fn end }
        function RUN_TIMERS()
            local timers = TIMERS
            TIMERS = {}
            for i = 1, #timers do timers[i]() end
        end
        """
    )
    lua.execute(SOURCE, "@sveltefx.lua")
    lua.execute('CALLBACKS["sfx:ready"]({}, function() end)')
    return lua


BENCH = """
local N, FIELDS = ...
local names = {}
for f = 1, FIELDS do names[f] = "hud:f" .. f end
local results = {}

local function time(name, calls_per_tick, fn)
    fn(N // 10) -- warm up
    SENT = 0
    local start = os.clock()
    fn(N)
    local seconds = os.clock() - start
    results[#results + 1] = { name = name, ns = seconds * 1e9 / N, calls_per_tick = calls_per_tick, sent = SENT }
end

time("direct SendNUIMessage({ action, data })", FIELDS, function(n)
    for i = 1, n // FIELDS do
        for f = 1, FIELDS do SendNUIMessage({ action = names[f], data = i }) end
    end
end)

time("SvelteFX.send", FIELDS, function(n)
    for i = 1, n // FIELDS do
        for f = 1, FIELDS do SvelteFX.send(names[f], i) end
    end
end)

time("SvelteFX.queue, flushed every tick", 1, function(n)
    for i = 1, n // FIELDS do
        for f = 1, FIELDS do SvelteFX.queue(names[f], i) end
        RUN_TIMERS()
    end
end)

time("SvelteFX.queue(name, data, false), flushed every tick", 1, function(n)
    for i = 1, n // FIELDS do
        for f = 1, FIELDS do SvelteFX.queue(names[f], i, false) end
        RUN_TIMERS()
    end
end)

return results
"""


def to_py(value):
    if lua55.lua_type(value) == "table":
        keys = list(value.keys())
        if keys and all(isinstance(k, int) for k in keys) and sorted(keys) == list(range(1, len(keys) + 1)):
            return [to_py(value[k]) for k in sorted(keys)]
        return {k: to_py(value[k]) for k in keys}
    return value


def tick_bytes():
    """JSON of one tick of 8 HUD fields, sent per field and batched."""
    lua = runtime()
    sent = []
    lua.globals().SendNUIMessage = lambda message: sent.append(to_py(message))
    for f in range(1, FIELDS + 1):
        lua.globals().SendNUIMessage(lua.table_from({"action": f"hud:f{f}", "data": 1234}))
    plain = sum(len(json.dumps(m, separators=(",", ":"))) for m in sent)
    sent.clear()
    lua.execute(f"for f = 1, {FIELDS} do SvelteFX.send('hud:f' .. f, 1234) end")
    send = sum(len(json.dumps(m, separators=(",", ":"))) for m in sent)
    sent.clear()
    lua.execute(f"for f = 1, {FIELDS} do SvelteFX.queue('hud:f' .. f, 1234) end RUN_TIMERS()")
    assert len(sent) == 1
    batch = len(json.dumps(sent[0], separators=(",", ":")))
    return {"plain": plain, "send": send, "batch": batch}


def main():
    lua = runtime()
    rows = [to_py(row) for row in to_py(lua.execute(BENCH, N, FIELDS))]
    for row in rows:
        expected = N if row["calls_per_tick"] == FIELDS else N // FIELDS
        assert row["sent"] == expected, row
    print(json.dumps({"version": lua.eval("_VERSION"), "rows": rows, "bytes": tick_bytes()}))


if __name__ == "__main__":
    main()
