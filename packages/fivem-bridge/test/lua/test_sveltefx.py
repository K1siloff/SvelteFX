"""Tests for lua/sveltefx.lua on a real Lua 5.5 VM (lupa), with the FiveM natives it uses mocked.

Run: python packages/fivem-bridge/test/lua/test_sveltefx.py
Requires: pip install "lupa>=2.5" (ships the lua55 runtime).
"""

import pathlib
import sys
import traceback

from lupa import lua55

SOURCE = (pathlib.Path(__file__).resolve().parents[2] / "lua" / "sveltefx.lua").read_text(encoding="utf-8")


def to_py(value):
    """Converts Lua tables to dicts/lists recursively."""
    if lua55.lua_type(value) == "table":
        keys = list(value.keys())
        if keys and all(isinstance(k, int) for k in keys) and sorted(keys) == list(range(1, len(keys) + 1)):
            return [to_py(value[k]) for k in sorted(keys)]
        return {k: to_py(value[k]) for k in keys}
    return value


class FiveM:
    """A fresh Lua 5.5 VM with mocked natives and sveltefx.lua loaded."""

    def __init__(self):
        self.lua = lua55.LuaRuntime(unpack_returned_tuples=True)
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
    assert env.lua.eval("_VERSION") == "Lua 5.5"
    assert env.sfx.protocol == 1 and env.sfx.resource == "demo"
    assert set(env.callbacks) == {"sfx:ready", "sfx:close"}
    assert "onResourceStop" in env.events
    # Any other global assignment in the file would have been rejected at compile time:
    try:
        lua55.LuaRuntime().execute("global X\nglobal<const> *\nY = 1")
    except lua55.LuaSyntaxError:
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
def releases_focus_when_the_resource_stops():
    env = FiveM()
    env.sfx.setVisible(True)
    env.events["onResourceStop"]("other-resource")
    assert env.focus[-1] == (True, True)
    env.events["onResourceStop"]("demo")
    assert env.focus[-1] == (False, False)


@test
def rejects_bad_arguments():
    env = FiveM()
    for code in ("SvelteFX.send('', 1)", "SvelteFX.send(nil, 1)", "SvelteFX.register('x', 42)"):
        try:
            env.lua.execute(code)
        except lua55.LuaError as error:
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
