"""Tests for lua/sveltefx.lua on a real Lua 5.5 VM (lupa), with the FiveM natives it uses mocked.

Run: python packages/fivem-bridge/test/lua/test_sveltefx.py
     python packages/fivem-bridge/test/lua/test_sveltefx.py --legacy
       the same tests for lua/sveltefx.legacy.lua (GTA V Legacy) on a Lua 5.4 VM; `global`
       declarations in test code and in the examples are removed first, as Lua 5.4 has none.
Requires: pip install "lupa>=2.5" (ships the lua55 and lua54 runtimes).
"""

import pathlib
import re
import sys
import traceback

from lupa import lua54, lua55

LEGACY = "--legacy" in sys.argv
LUA = lua54 if LEGACY else lua55
LUA_DIR = pathlib.Path(__file__).resolve().parents[2] / "lua"
SOURCE = (LUA_DIR / ("sveltefx.legacy.lua" if LEGACY else "sveltefx.lua")).read_text(encoding="utf-8")
GLOBAL_DECLARATION = re.compile(r"^[ \t]*global\b[^\n]*$", re.M)


class Runtime:
    """A lupa runtime. On Lua 5.4, `global` declarations are removed from the code it runs."""

    def __init__(self):
        self.runtime = LUA.LuaRuntime(unpack_returned_tuples=True)

    def execute(self, code, *args):
        if LEGACY:
            code = GLOBAL_DECLARATION.sub("", code)
        return self.runtime.execute(code, *args)

    def __getattr__(self, name):
        return getattr(self.runtime, name)
EXAMPLES = pathlib.Path(__file__).resolve().parents[4] / "examples"


def to_py(value):
    """Converts Lua tables to dicts/lists recursively."""
    if LUA.lua_type(value) == "table":
        keys = list(value.keys())
        if keys and all(isinstance(k, int) for k in keys) and sorted(keys) == list(range(1, len(keys) + 1)):
            return [to_py(value[k]) for k in sorted(keys)]
        return {k: to_py(value[k]) for k in keys}
    return value


class FiveM:
    """A fresh Lua 5.5 VM with mocked natives and sveltefx.lua loaded."""

    def __init__(self):
        self.lua = Runtime()
        self.messages = []
        self.callbacks = {}
        self.events = {}
        self.timers = []
        self.focus = []
        self.keep_input = []
        self.prints = []
        g = self.lua.globals()
        g.GetCurrentResourceName = lambda: "demo"
        g.SendNUIMessage = lambda msg: self.messages.append(to_py(msg))
        g.RegisterNUICallback = lambda name, fn: self.callbacks.__setitem__(name, fn)
        g.AddEventHandler = lambda name, fn: self.events.__setitem__(name, fn)
        g.SetNuiFocus = lambda a, b: self.focus.append((a, b))
        g.SetNuiFocusKeepInput = lambda a: self.keep_input.append(a)
        g.print = lambda *args: self.prints.append(" ".join(str(a) for a in args))
        g["__timer"] = lambda fn: self.timers.append(fn)
        self.kvp = {}
        g.GetResourceKvpString = lambda key: self.kvp.get(key)
        g.SetResourceKvp = lambda key, value: self.kvp.__setitem__(key, value)
        g.DeleteResourceKvp = lambda key: self.kvp.pop(key, None)
        # `Citizen` must exist before the file runs, as in FiveM.
        self.lua.execute("_ENV.Citizen = { SetTimeout = function(ms, fn) __timer(fn) end }")
        self.lua.execute(SOURCE, "@sveltefx.lua")
        self.sfx = g.SvelteFX

    def load_example(self, name):
        """Runs examples/<name>/client.lua after sveltefx.lua, with the natives the examples use."""
        g = self.lua.globals()
        self.commands = {}
        self.key_mappings = []
        self.threads = []
        g.RegisterCommand = lambda name, fn, restricted: self.commands.__setitem__(name, fn)
        g.RegisterKeyMapping = lambda *args: self.key_mappings.append(tuple(args))
        g.GetCloudTimeAsInt = lambda: 1_800_000_000
        g.PlayerPedId = lambda: 1
        g.PlayerId = lambda: 0
        g.GetPlayerName = lambda player: "Tester"
        g.GetEntityHealth = lambda ped: 200
        g.GetEntitySpeed = lambda ped: 0.0
        g.GetPedArmour = lambda ped: 0
        g.Wait = lambda ms: None
        g.CreateThread = lambda fn: self.threads.append(fn)
        self.lua.execute("Citizen.CreateThread = CreateThread")
        source = (EXAMPLES / name / "client.lua").read_text(encoding="utf-8")
        self.lua.execute(source, f"@examples/{name}/client.lua")

    def nui_call(self, name, data=None):
        replies = []
        self.callbacks[name](data if data is not None else self.lua.table(), lambda r=None: replies.append(to_py(r)))
        return replies

    def run_timers(self):
        timers, self.timers = self.timers, []
        for fn in timers:
            fn()

    def fn(self, code):
        return self.lua.eval(code)


TESTS = []


def test(fn):
    TESTS.append(fn)
    return fn


@test
def compiles_as_lua_5_5_and_only_declares_SvelteFX():
    env = FiveM()
    assert env.lua.eval("_VERSION") == ("Lua 5.4" if LEGACY else "Lua 5.5")
    assert env.sfx.protocol == 1 and env.sfx.resource == "demo"
    assert set(env.callbacks) == {"sfx:ready", "sfx:close", "sfx:error"}
    assert "onResourceStop" in env.events
    if LEGACY:
        # the generated file is up to date with sveltefx.lua, and has no Lua 5.5 syntax left
        assert "global" not in [line.split(" ")[0] for line in SOURCE.splitlines()]
        return
    # Any other global assignment in the file would have been rejected at compile time:
    try:
        lua55.LuaRuntime().execute("global X\nglobal<const> *\nY = 1")
    except LUA.LuaSyntaxError:
        pass
    else:
        raise AssertionError("global<const> * should reject undeclared assignments")


@test
def holds_messages_until_the_page_is_ready():
    env = FiveM()
    env.sfx.send("hud:health", 80)
    env.sfx.send("hud:health", 70)
    assert env.messages == []
    ready = env.fn("function() _ENV.READY_CALLS = (_ENV.READY_CALLS or 0) + 1 end")
    env.lua.execute("global READY_CALLS")  # no-op declaration for the test VM
    env.sfx.onReady(ready)
    assert env.sfx.isReady() is False
    replies = env.nui_call("sfx:ready", env.lua.table_from({"protocol": 1}))
    assert replies == [{"__sfx": 1, "ok": True, "data": {"resource": "demo", "protocol": 1}}]
    assert env.messages == [
        {"__sfx": 1, "action": "hud:health", "data": 80, "seq": 1},
        {"__sfx": 1, "action": "hud:health", "data": 70, "seq": 2},
    ]
    assert env.lua.globals().READY_CALLS == 1
    assert env.sfx.isReady() is True


@test
def numbers_messages_per_name_after_ready():
    env = FiveM()
    env.nui_call("sfx:ready")
    env.sfx.send("a", 1)
    env.sfx.send("b", 1)
    env.sfx.send("a", 2)
    assert [(m["action"], m["seq"]) for m in env.messages] == [("a", 1), ("b", 1), ("a", 2)]


@test
def queue_batches_one_message_per_tick_and_coalesces():
    env = FiveM()
    env.nui_call("sfx:ready")
    for value in range(5):
        env.sfx.queue("hud:speed", value)
    env.sfx.queue("hud:health", 50)
    env.sfx.queue("chat:line", "a", False)
    env.sfx.queue("chat:line", "b", False)
    assert env.messages == [] and len(env.timers) == 1
    env.run_timers()
    assert len(env.messages) == 1
    batch = env.messages[0]
    assert batch["__sfx"] == 1
    assert [(m["action"], m["data"]) for m in batch["batch"]] == [
        ("hud:speed", 4),
        ("hud:health", 50),
        ("chat:line", "a"),
        ("chat:line", "b"),
    ]
    assert batch["batch"][0]["seq"] == 5
    # Next tick starts a new batch.
    env.sfx.queue("hud:speed", 9)
    env.sfx.flush()
    assert env.messages[1]["batch"][0]["data"] == 9


@test
def register_reports_results_and_errors():
    env = FiveM()
    env.sfx.register("inventory:use", env.fn("function(data) return { used = data.slot == 1 } end"))
    env.sfx.register("explode", env.fn("function() error('not enough money', 0) end"))
    assert env.nui_call("inventory:use", env.lua.table_from({"slot": 1})) == [
        {"__sfx": 1, "ok": True, "data": {"used": True}}
    ]
    assert env.nui_call("explode") == [{"__sfx": 1, "ok": False, "error": "not enough money"}]


@test
def register_async_answers_once():
    env = FiveM()
    env.lua.execute("global LATER")
    env.sfx.registerAsync(
        "slow",
        env.fn("function(data, resolve, reject) _ENV.LATER = function() resolve(data.n * 2); resolve(0); reject('x') end end"),
    )
    replies = []
    env.callbacks["slow"](env.lua.table_from({"n": 21}), lambda r=None: replies.append(to_py(r)))
    assert replies == []
    env.lua.globals().LATER()
    assert replies == [{"__sfx": 1, "ok": True, "data": 42}]
    env.sfx.registerAsync("fails", env.fn("function() error('db down', 0) end"))
    assert env.nui_call("fails") == [{"__sfx": 1, "ok": False, "error": "db down"}]
    # answered first, then failed: the page keeps its answer, the error is printed in F8
    env.sfx.registerAsync("late", env.fn("function(data, resolve) resolve(1); error('lost item', 0) end"))
    assert env.nui_call("late") == [{"__sfx": 1, "ok": True, "data": 1}]
    assert any("late failed after answering: lost item" in line for line in env.prints)


@test
def set_visible_and_close_manage_focus():
    env = FiveM()
    env.nui_call("sfx:ready")
    env.lua.execute("global CLOSED")
    env.sfx.onClose(env.fn("function() _ENV.CLOSED = true end"))
    env.sfx.setVisible(True, env.lua.table_from({"keepInput": True}))
    assert env.sfx.isVisible() is True
    assert env.focus[-1] == (True, True) and env.keep_input[-1] is True
    assert env.messages[-1] == {"__sfx": 1, "action": "sfx:visible", "data": True, "seq": 1}

    assert env.nui_call("sfx:close") == [{"__sfx": 1, "ok": True}]
    assert env.sfx.isVisible() is False
    assert env.focus[-1] == (False, False) and env.keep_input[-1] is False
    assert env.lua.globals().CLOSED is True


@test
def a_reloaded_page_learns_whether_it_is_shown():
    env = FiveM()
    env.nui_call("sfx:ready")
    env.sfx.setVisible(True)
    # the page reloads (nui_devtools, CEF crash): Lua still shows it and holds the focus
    env.messages.clear()
    env.nui_call("sfx:ready")
    assert env.messages == [{"__sfx": 1, "action": "sfx:visible", "data": True, "seq": 2}]
    assert env.focus[-1] == (True, True)
    env.sfx.setVisible(False)
    env.messages.clear()
    env.nui_call("sfx:ready")
    assert env.messages == [{"__sfx": 1, "action": "sfx:visible", "data": False, "seq": 4}]

    # a resource that never calls setVisible (an always-visible HUD) is left alone
    hud = FiveM()
    hud.nui_call("sfx:ready")
    hud.nui_call("sfx:ready")
    assert hud.messages == []


@test
def releases_focus_when_the_resource_stops():
    env = FiveM()
    env.sfx.setVisible(True)
    env.events["onResourceStop"]("other-resource")
    assert env.focus[-1] == (True, True)
    env.events["onResourceStop"]("demo")
    assert env.focus[-1] == (False, False)


@test
def a_restarted_resource_starts_clean_and_keeps_its_storage():
    # `restart demo` while the page is open with the cursor, with a message still queued
    env = FiveM()
    env.sfx.enableStorage()
    env.nui_call("sfx:ready")
    env.sfx.setVisible(True)
    env.nui_call("sfx:kvp:set", env.lua.table_from({"key": "settings", "value": '{"v":2}'}))
    env.sfx.queue("hud:speed", 42)
    env.events["onResourceStop"]("demo")
    assert env.focus[-1] == (False, False) and env.keep_input[-1] is False

    # FiveM starts the resource again: a new Lua state, a new page, the same KVP
    after = FiveM()
    after.kvp = env.kvp
    after.sfx.enableStorage()
    assert after.sfx.isVisible() is False and after.sfx.isReady() is False
    assert after.focus == []  # the new instance does not touch the focus until asked
    after.sfx.send("hud:speed", 10)
    assert after.messages == []  # held until the new page is ready
    after.run_timers()  # the old instance's queued tick never reaches the new state
    assert after.messages == []
    after.nui_call("sfx:ready")
    assert after.messages == [{"__sfx": 1, "action": "hud:speed", "data": 10, "seq": 1}]
    stored = after.nui_call("sfx:kvp:get", after.lua.table_from({"key": "settings"}))
    assert stored == [{"__sfx": 1, "ok": True, "data": '{"v":2}'}]


@test
def rejects_bad_arguments():
    env = FiveM()
    for code in ("SvelteFX.send('', 1)", "SvelteFX.send(nil, 1)", "SvelteFX.register('x', 42)"):
        try:
            env.lua.execute(code)
        except LUA.LuaError as error:
            assert "SvelteFX." in str(error)
        else:
            raise AssertionError(f"{code} should fail")


@test
def handler_errors_do_not_break_other_handlers():
    env = FiveM()
    env.lua.execute("global SECOND")
    env.sfx.onReady(env.fn("function() error('boom') end"))
    env.sfx.onReady(env.fn("function() _ENV.SECOND = true end"))
    env.nui_call("sfx:ready")
    assert env.lua.globals().SECOND is True
    assert any("onReady handler failed" in line for line in env.prints)


@test
def storage_keeps_values_in_the_resource_kvp():
    env = FiveM()
    assert "sfx:kvp:get" not in env.callbacks  # opt-in
    env.sfx.enableStorage()
    env.sfx.enableStorage()  # idempotent
    key = env.lua.table_from({"key": "settings"})
    assert env.nui_call("sfx:kvp:get", key) == [{"__sfx": 1, "ok": True}]
    assert env.nui_call("sfx:kvp:set", env.lua.table_from({"key": "settings", "value": '{"v":1}'})) == [
        {"__sfx": 1, "ok": True, "data": True}
    ]
    assert env.kvp == {"sfx:settings": '{"v":1}'}
    assert env.nui_call("sfx:kvp:get", key) == [{"__sfx": 1, "ok": True, "data": '{"v":1}'}]
    assert env.nui_call("sfx:kvp:remove", key)[0]["ok"] is True
    assert env.kvp == {}
    bad = env.nui_call("sfx:kvp:set", env.lua.table_from({"key": "", "value": "x"}))
    assert bad[0]["ok"] is False and "storage key" in bad[0]["error"]
    big = env.nui_call("sfx:kvp:set", env.lua.table_from({"key": "a", "value": "x" * 70000}))
    assert big[0]["ok"] is False and "larger than 65536" in big[0]["error"]


@test
def page_errors_are_printed_and_handled():
    env = FiveM()
    received = []
    wrap = env.lua.eval("function(fn) return function(error) fn(error) end end")
    env.sfx.onPageError(wrap(lambda error: received.append(to_py(error))))
    replies = env.nui_call(
        "sfx:error",
        env.lua.table_from(
            {
                "kind": "component",
                "name": "Bank",
                "message": "TypeError: balance is undefined",
                "stack": "at Bank (bank.js:1:2)",
                "dropped": 3,
            }
        ),
    )
    assert replies[0]["ok"] is True
    assert env.prints[0] == "^1[sveltefx] page error (component) in Bank: TypeError: balance is undefined^7"
    assert env.prints[1] == "^1at Bank (bank.js:1:2)^7"
    assert "3 earlier page errors" in env.prints[2]
    assert received == [
        {
            "kind": "component",
            "name": "Bank",
            "message": "TypeError: balance is undefined",
            "stack": "at Bank (bank.js:1:2)",
            "dropped": 3,
        }
    ]

    # anything else is answered and ignored; a failing handler does not stop the others
    env.prints.clear()
    assert env.nui_call("sfx:error", env.lua.table_from({"kind": "page"}))[0]["ok"] is True
    assert env.prints == [] and len(received) == 1
    env.sfx.onPageError(env.lua.eval("function() error('boom') end"))
    env.nui_call("sfx:error", env.lua.table_from({"kind": "page", "name": "", "message": "x"}))
    assert env.prints[0] == "^1[sveltefx] page error (page): x^7"
    assert "onPageError handler failed" in env.prints[1] and len(received) == 2


@test
def every_example_runs_on_lua_5_5():
    names = sorted(p.name for p in EXAMPLES.iterdir() if (p / "client.lua").exists())
    assert {"minimal", "kit", "phone", "hud"} <= set(names), names
    for name in names:
        env = FiveM()
        env.load_example(name)
        assert env.commands, f"{name} registers no command"


@test
def phone_example_messages_and_bank():
    env = FiveM()
    env.load_example("phone")
    assert set(env.commands) == {"phone"}
    assert env.key_mappings == [("phone", "Open the phone", "keyboard", "F1")]
    env.nui_call("sfx:ready")
    table = env.lua.table_from

    contacts = env.nui_call("contacts:list")[0]["data"]
    assert [c["id"] for c in contacts] == ["alex", "sam", "jordan"]
    assert [m["text"] for m in env.nui_call("messages:list", table({"contact": "alex"}))[0]["data"]] == [
        "Meet at the pier at 8?"
    ]
    # Lua returns an empty table for an empty thread: the page treats it as an empty list.
    assert env.nui_call("messages:list", table({"contact": "sam"}))[0]["ok"] is True

    sent = env.nui_call("messages:send", table({"contact": "sam", "text": "  hi  "}))[0]
    assert sent["ok"] and sent["data"]["text"] == "hi" and sent["data"]["from"] == "me"
    assert env.nui_call("messages:send", table({"contact": "sam", "text": "   "}))[0]["error"] == "empty message"
    assert env.nui_call("messages:send", table({"contact": "nobody", "text": "x"}))[0]["error"] == "unknown contact"
    env.run_timers()
    replies = [m for m in env.messages if m.get("action") == "messages:new"]
    assert len(replies) == 1 and replies[0]["data"]["contact"] == "sam" and replies[0]["data"]["from"] == "sam"

    account = env.nui_call("bank:account")[0]["data"]
    assert account["balance"] == 2500
    ok = env.nui_call("bank:transfer", table({"to": "555-0102", "amount": 150}))[0]
    assert ok["ok"] and ok["data"]["balance"] == 2350
    assert ok["data"]["transaction"]["label"] == "Transfer to Sam" and ok["data"]["transaction"]["amount"] == -150
    assert "not enough money" in env.nui_call("bank:transfer", table({"to": "555-0102", "amount": 5000}))[0]["error"]
    assert "whole number" in env.nui_call("bank:transfer", table({"to": "555-0102", "amount": 1.5}))[0]["error"]
    assert "no account" in env.nui_call("bank:transfer", table({"to": "555-9999", "amount": 1}))[0]["error"]
    history = env.nui_call("bank:account")[0]["data"]["history"]
    assert [t["amount"] for t in history] == [-150]

    # /phone bank opens the phone on the bank app.
    env.commands["phone"](0, table({1: "bank"}))
    actions = [m.get("action") for m in env.messages]
    assert "router:navigate" in actions and actions[-1] == "sfx:visible"


HUD_NATIVES = """
MOCK = { vehicle = 0, speed = 0.0, rpm = 0.2, gear = 1, fuel = 32.5, tank = 65.0, engine = 1000.0,
         health = 200, armour = 50, underwater = false, oxygen = 10.0, talking = false,
         cam = -90.0, paused = false }
IsPedSwimmingUnderWater = function() return MOCK.underwater end
GetPlayerUnderwaterTimeRemaining = function() return MOCK.oxygen end
GetEntityHealth = function() return MOCK.health end
GetPedArmour = function() return MOCK.armour end
NetworkIsPlayerTalking = function() return MOCK.talking end
GetVehiclePedIsIn = function() return MOCK.vehicle end
GetVehicleHandlingFloat = function(_, class, field)
    assert(class == "CHandlingData" and field == "fPetrolTankVolume")
    return MOCK.tank
end
GetEntitySpeed = function() return MOCK.speed end
GetVehicleCurrentRpm = function() return MOCK.rpm end
GetVehicleCurrentGear = function() return MOCK.gear end
GetVehicleFuelLevel = function() return MOCK.fuel end
GetVehicleEngineHealth = function() return MOCK.engine end
GetEntityCoords = function() return { x = 1.0, y = 2.0, z = 3.0 } end
GetStreetNameAtCoord = function() return 11, 0 end
GetStreetNameFromHashKey = function(hash) return hash == 11 and "Vespucci Blvd" or "?" end
GetNameOfZone = function() return "DOWNT" end
GetLabelText = function(code) return code == "DOWNT" and "Downtown" or "NULL" end
GetGameplayCamRot = function() return { z = MOCK.cam } end
IsPauseMenuActive = function() return MOCK.paused end
"""


@test
def hud_example_sends_only_differences():
    env = FiveM()
    env.load_example("hud")
    env.lua.execute(HUD_NATIVES)
    g = env.lua.globals()
    mock = g.MOCK
    assert set(env.commands) == {"hud", "hudunits"}

    env.nui_call("sfx:ready")
    sent = [(m.get("action"), m.get("data")) for m in env.messages]
    assert ("hud:units", "kmh") in sent and sent[-1] == ("sfx:visible", True)
    assert env.focus[-1] == (False, False)  # a HUD never takes the focus

    # each loop iteration ends at its Wait: run the threads one iteration at a time
    g.Wait = env.lua.eval("coroutine.yield")
    wrap = env.lua.eval("coroutine.wrap")
    vehicle_loop, status_loop = (wrap(fn) for fn in env.threads)

    def tick(*loops):
        before = len(env.messages)
        for loop in loops:
            loop()
        env.run_timers()
        batches = [m for m in env.messages[before:] if "batch" in m]
        assert len(batches) <= 1, batches
        others = [(m.get("action"), m.get("data")) for m in env.messages[before:] if "batch" not in m]
        return ([(m["action"], m.get("data")) for m in batches[0]["batch"]] if batches else []), others

    batch, _ = tick(vehicle_loop, status_loop)
    assert batch == [
        ("hud:status", {"health": 100, "armour": 50, "oxygen": -1, "talking": False}),
        ("hud:location", {"street": "Vespucci Blvd", "crossing": "", "zone": "Downtown", "heading": 90}),
    ], batch
    assert tick(vehicle_loop, status_loop) == ([], [])  # nothing changed, nothing sent

    # entering a vehicle sends all of it, then only what changes
    mock.vehicle, mock.speed, mock.rpm, mock.gear, mock.health = 7, 20.04, 0.5, 3, 150
    batch, _ = tick(vehicle_loop, status_loop)
    assert batch == [
        ("hud:vehicle", {"speed": 20.0, "rpm": 0.5, "gear": 3, "fuel": 50.0, "engine": 100.0}),
        ("hud:status", {"health": 50}),
    ], batch
    mock.speed = 25.0
    assert tick(vehicle_loop)[0] == [("hud:vehicle", {"speed": 25.0})]

    # two differences in one tick both arrive, in order (no coalescing of differences)
    mock.speed = 30.0
    vehicle_loop()
    mock.rpm = 0.9
    batch, _ = tick(vehicle_loop)
    assert batch == [("hud:vehicle", {"speed": 30.0}), ("hud:vehicle", {"rpm": 0.9})], batch

    # leaving it: one message without data
    mock.vehicle = 0
    assert tick(vehicle_loop)[0] == [("hud:vehicle", None)]

    # under water: oxygen as a share of the most seen during the dive
    mock.underwater, mock.oxygen = True, 10.0
    assert tick(status_loop)[0] == [("hud:status", {"oxygen": 100.0})]
    mock.oxygen = 4.0
    assert tick(status_loop)[0] == [("hud:status", {"oxygen": 40.0})]

    # the pause menu hides the HUD and showing it again does not take the focus
    mock.underwater, mock.paused = False, True
    batch, others = tick(status_loop)
    assert batch == [("hud:status", {"oxygen": -1})] and others == [("sfx:visible", False)]
    mock.paused = False
    assert tick(status_loop)[1] == [("sfx:visible", True)] and env.focus[-1] == (False, False)

    # /hudunits is saved in the resource KVP
    env.commands["hudunits"](0, env.lua.table())
    assert env.kvp["hud:units"] == "mph" and env.messages[-1]["data"] == "mph"

    # a reloaded page gets everything again
    env.nui_call("sfx:ready")
    batch, _ = tick(vehicle_loop, status_loop)
    assert [name for name, _ in batch] == ["hud:status", "hud:location"]
    assert batch[0][1] == {"health": 50, "armour": 50, "oxygen": -1, "talking": False}


def main():
    failed = 0
    for fn in TESTS:
        try:
            fn()
            print(f"  ok   {fn.__name__}")
        except Exception:
            failed += 1
            print(f"  FAIL {fn.__name__}")
            traceback.print_exc()
    print(f"\n{len(TESTS) - failed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
