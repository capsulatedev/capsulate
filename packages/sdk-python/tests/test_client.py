import asyncio
import base64
import json

import httpx
import pytest

from capsulate import AsyncCapsulate, Capsulate, CapsulateAuthError, CapsulateError
from capsulate._http import LaunchLoop, check_base_url

KEY = "cap_live_test_key"


class Api:
    """A fake API: records every request and answers from a handler."""

    def __init__(self, handler):
        self.handler = handler
        self.calls = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else None
        self.calls.append((request.method, request.url.path, dict(request.url.params), body, request.headers))
        out = self.handler(request.method, request.url.path, body, request)
        if isinstance(out, httpx.Response):
            return out
        status, payload = out
        return httpx.Response(status, json=payload)


def client(api, **kw):
    kw.setdefault("team_id", "team-1")
    return Capsulate(KEY, base_url="https://api.example.test", http_client=httpx.Client(transport=httpx.MockTransport(api)), **kw)


def aclient(api, **kw):
    kw.setdefault("team_id", "team-1")
    return AsyncCapsulate(KEY, base_url="https://api.example.test", http_client=httpx.AsyncClient(transport=httpx.MockTransport(api)), **kw)


ACTIVE = {"sessionId": "s-1", "status": "ACTIVE", "templateId": "ubuntu-22.04-headless", "connectionHost": "ssh.example.test",
          "connectionPortSsh": 22001, "ephemeralUsername": "user-abcdefgh", "ephemeralSshKey": "-----BEGIN RSA PRIVATE KEY-----"}


def test_credentials_and_base_url_rules(monkeypatch):
    monkeypatch.delenv("CAPSULATE_API_KEY", raising=False)
    monkeypatch.delenv("CAPSULATE_TOKEN", raising=False)
    with pytest.raises(CapsulateAuthError):
        Capsulate()
    with pytest.raises(ValueError, match="plain http"):
        Capsulate(KEY, base_url="http://api.example.test")
    check_base_url("http://localhost:8080")
    check_base_url("http://127.0.0.1:8080")
    check_base_url("http://[::1]:8080")
    check_base_url("http://10.0.0.5", allow_insecure=True)
    with pytest.raises(ValueError):
        check_base_url("ftp://api.example.test")
    monkeypatch.setenv("CAPSULATE_API_KEY", KEY)
    c = Capsulate(base_url="https://api.example.test")
    assert KEY not in repr(c)


def test_launch_sends_the_documented_body_and_returns_a_handle():
    api = Api(lambda m, p, b, r: (201, ACTIVE))
    cap = client(api)
    box = cap.capsules.create("ubuntu", size="2c4g", egress=[], persistent=True, idle_minutes=30, env={"A": "1"})
    method, path, _, body, headers = api.calls[0]
    assert (method, path) == ("POST", "/api/v1/sessions")
    assert body == {"teamId": "team-1", "templateId": "ubuntu", "size": "2c4g", "egress": {"allow": []},
                    "persistent": True, "idleMinutes": 30, "env": {"A": "1"}}
    assert headers["Authorization"] == f"Bearer {KEY}"
    assert headers["Idempotency-Key"].startswith("launch-")
    assert headers["User-Agent"].startswith("capsulate-python/")
    assert box.id == "s-1" and box.status == "ACTIVE"
    assert box.ssh["port"] == 22001 and box.ssh["username"] == "user-abcdefgh"
    assert "PRIVATE KEY" not in repr(box)


def test_launch_refuses_idle_minutes_alone_and_an_empty_launch():
    cap = client(Api(lambda *a: (500, {})))
    with pytest.raises(CapsulateError, match="persistent"):
        cap.capsules.create("ubuntu", idle_minutes=5)
    with pytest.raises(CapsulateError, match="template"):
        cap.capsules.create()


def test_launch_can_wait_for_ssh_and_the_capsule_says_how_ready_it_is():
    # FEAT-34 step 5: a plain headless launch answers once commands run; wait_for="ssh" answers once SSH works.
    settling = {**ACTIVE, "ready": {"exec": True, "ssh": False, "console": False}}
    api = Api(lambda m, p, b, r: (201, settling))
    cap = client(api)
    box = cap.capsules.create("ubuntu")
    cap.capsules.create("ubuntu", wait_for="ssh")
    assert "waitFor" not in api.calls[0][3]
    assert api.calls[1][3]["waitFor"] == "ssh"
    assert box.ready == {"exec": True, "ssh": False, "console": False}
    assert client(Api(lambda m, p, b, r: (201, ACTIVE))).capsules.create("ubuntu").ready is None
    with pytest.raises(CapsulateError, match="wait_for"):
        cap.capsules.create("ubuntu", wait_for="soon")


def test_launch_asks_again_with_the_same_key_while_creating_and_after_a_drop():
    answers = iter([
        httpx.Response(502, text="bad gateway"),
        httpx.Response(202, json={"status": "CREATING", "retryAfterSec": 3}),
        httpx.Response(202, json={"status": "CREATING"}),
        httpx.Response(201, json=ACTIVE),
    ])
    api = Api(lambda *a: next(answers))
    cap = client(api)
    slept = []
    cap._sleep = slept.append
    box = cap.capsules.create("ubuntu", idempotency_key="launch-fixed")
    assert box.id == "s-1"
    assert [c[4]["Idempotency-Key"] for c in api.calls] == ["launch-fixed"] * 4
    assert slept == [2.0, 3.0, 5.0]


def test_a_refused_launch_is_not_asked_again():
    api = Api(lambda *a: (503, {"error": "no_capacity", "message": "No machine is free right now"}))
    cap = client(api)
    cap._sleep = lambda s: None
    with pytest.raises(CapsulateError) as e:
        cap.capsules.create("ubuntu")
    assert e.value.status == 503 and e.value.code == "no_capacity" and str(e.value) == "No machine is free right now"
    assert len(api.calls) == 1


def test_launch_gives_up_after_drops_before_any_answer():
    api = Api(lambda *a: httpx.Response(504))
    cap = client(api)
    cap._sleep = lambda s: None
    with pytest.raises(CapsulateError):
        cap.capsules.create("ubuntu")
    assert len(api.calls) == 5  # the first try and four more


def test_launch_still_creating_at_the_deadline_names_its_key():
    now = [0.0]
    loop = LaunchLoop(key="launch-k", limit=10, clock=lambda: now[0])
    assert loop.on_answer({"status": "CREATING", "retryAfterSec": 4}) == 4
    now[0] = 11
    with pytest.raises(CapsulateError, match='idempotency_key="launch-k"'):
        loop.on_answer({"status": "CREATING"})


def test_team_is_looked_up_once_when_not_configured():
    def handler(m, p, b, r):
        if p == "/api/v1/teams":
            return 200, [{"id": "team-9", "name": "Mine"}]
        return 200, []

    api = Api(handler)
    cap = Capsulate(KEY, base_url="https://api.example.test", http_client=httpx.Client(transport=httpx.MockTransport(api)))
    cap.capsules.list()
    cap.capsules.history()
    paths = [c[1] for c in api.calls]
    assert paths == ["/api/v1/teams", "/api/v1/teams/team-9/sessions/active", "/api/v1/teams/team-9/sessions/history"]


def test_capsule_operations_hit_their_routes():
    def handler(m, p, b, r):
        if p.endswith("/files") and m == "GET":
            return 200, {"path": "/etc/hostname", "contentB64": base64.b64encode(b"box\n").decode()}
        if p.endswith("/screenshot"):
            return 200, {"imageB64": base64.b64encode(b"\x89PNG").decode(), "width": 1280, "height": 800}
        if p.endswith("/snapshots"):
            return 200, {"snapshots": [{"id": "snap-1"}]}
        return 200, {"ok": True, "stdout": "hi\n", "stderr": "", "exitCode": 0}

    api = Api(handler)
    box = client(api).capsules.attach("s-1")
    assert box.run("echo hi")["stdout"] == "hi\n"
    assert box.run("print(1)", lang="python", timeout_sec=5)
    assert box.read_text("/etc/hostname") == "box\n"
    assert box.read_bytes("/etc/hostname") == b"box\n"
    box.write_file("/tmp/a.sh", "echo a", mode="0755")
    box.set_env({"TOKEN": "x"}, secret=True)
    assert box.screenshot_bytes(format="jpeg", scale=0.5) == b"\x89PNG"
    box.click(10, 20, count=2, screenshot=True)
    box.type("hello")
    box.key("ctrl+l", "Return")
    box.scroll(5, 5, 0, -3)
    box.drag(1, 2, 3, 4)
    box.pen(path=[(10, 20.5), (300, 40)], pressure=[0.2, 0.9], taper={"in": 0.1}, tiltX=30, tool="eraser")
    box.find_element({"role": "push button", "name": "Save"}, limit=1)
    box.ui_tree(max_depth=4)
    box.open("https://example.com", kind="url")
    assert box.snapshots() == [{"id": "snap-1"}]
    box.snapshot("before")
    box.delete_snapshot("snap-1")
    box.console_link(mode="control", ttl_sec=600)
    box.forward_port(8080, name="web")
    box.remove_port(31001)
    box.destroy()
    seen = [(c[0], c[1]) for c in api.calls]
    p = "/api/v1/sessions/s-1"
    assert seen == [
        ("POST", p + "/exec"), ("POST", p + "/exec"), ("GET", p + "/files"), ("GET", p + "/files"), ("POST", p + "/files"),
        ("POST", p + "/env"), ("POST", p + "/screenshot"), ("POST", p + "/click"), ("POST", p + "/type"), ("POST", p + "/key"),
        ("POST", p + "/scroll"), ("POST", p + "/drag"), ("POST", p + "/pen"), ("POST", p + "/find_element"), ("POST", p + "/ui_tree"), ("POST", p + "/open"),
        ("GET", p + "/snapshots"), ("POST", p + "/snapshot"), ("DELETE", p + "/snapshots/snap-1"), ("POST", p + "/console-link"),
        ("POST", p + "/ports"), ("DELETE", p + "/ports/31001"), ("DELETE", p),
    ]
    assert api.calls[0][3] == {"sessionId": "s-1", "cmd": ["/bin/sh", "-lc", "echo hi"]}
    assert api.calls[1][3] == {"sessionId": "s-1", "cmd": ["python3", "-c", "print(1)"], "timeoutSec": 5}
    assert api.calls[2][2] == {"path": "/etc/hostname"}
    assert api.calls[4][3] == {"sessionId": "s-1", "path": "/tmp/a.sh", "contentB64": base64.b64encode(b"echo a").decode(), "mode": "0755"}
    assert api.calls[7][3] == {"sessionId": "s-1", "x": 10, "y": 20, "button": "left", "count": 2, "screenshot": True}
    assert api.calls[9][3]["keys"] == ["ctrl+l", "Return"]
    assert api.calls[12][3] == {"sessionId": "s-1", "tool": "eraser", "path": [[10, 20.5], [300, 40]], "pressure": [0.2, 0.9],
                                "taper": {"in": 0.1}, "tiltX": 30}
    assert api.calls[13][3]["selector"] == {"role": "push button", "name": "Save"}
    assert api.calls[19][3] == {"mode": "control", "ttlSec": 600}
    assert api.calls[20][3] == {"privatePort": 8080, "name": "web"}


def test_touch_and_key_hold():
    api = Api(lambda *a: (200, {"ok": True}))
    box = client(api).capsules.attach("s-1")
    box.touch("pinch", x=640, y=400, scale=2)
    box.touch(contacts=[{"path": [[1, 2]], "holdMs": 800}], screenshot=True)
    box.key("w", hold_ms=300)
    box.key("Return")
    p = "/api/v1/sessions/s-1"
    assert [(c[0], c[1]) for c in api.calls] == [("POST", p + "/touch"), ("POST", p + "/touch"), ("POST", p + "/key"), ("POST", p + "/key")]
    assert api.calls[0][3] == {"sessionId": "s-1", "gesture": "pinch", "x": 640, "y": 400, "scale": 2}
    assert api.calls[1][3] == {"sessionId": "s-1", "contacts": [{"path": [[1, 2]], "holdMs": 800}], "screenshot": True}
    assert api.calls[2][3] == {"sessionId": "s-1", "keys": ["w"], "holdMs": 300}
    assert api.calls[3][3] == {"sessionId": "s-1", "keys": ["Return"]}


def test_capture_audio_and_play_to_mic():
    api = Api(lambda *a: (200, {"ok": True, "audio": "UklGRg==", "silent": False}))
    box = client(api).capsules.attach("s-1")
    res = box.capture_audio(2, from_="last")
    assert res["wav_bytes"] == b"RIFF"
    box.capture_audio(1.5, rate=48000)
    box.play_to_mic(b"RIFF", wait=False)
    box.play_to_mic("UklGRg==")
    p = "/api/v1/sessions/s-1"
    assert [(c[0], c[1]) for c in api.calls] == [("POST", p + "/audio/capture")] * 2 + [("POST", p + "/audio/play_to_mic")] * 2
    assert api.calls[0][3] == {"sessionId": "s-1", "seconds": 2, "from": "last"}
    assert api.calls[1][3] == {"sessionId": "s-1", "seconds": 1.5, "rate": 48000}
    assert api.calls[2][3] == {"sessionId": "s-1", "audio": "UklGRg==", "wait": False}
    assert api.calls[3][3] == {"sessionId": "s-1", "audio": "UklGRg=="}


def test_exec_takes_an_argv_list_not_a_string():
    box = client(Api(lambda *a: (200, {}))).capsules.attach("s-1")
    with pytest.raises(TypeError):
        box.exec("rm -rf /tmp/x")
    with pytest.raises(ValueError):
        box.run("x", lang="ruby")


def test_dot_segment_ids_are_refused_before_anything_is_sent():
    api = Api(lambda *a: (200, {}))
    cap = client(api)
    for snapshot_id in ("..", "."):
        with pytest.raises(CapsulateError, match="may not be"):
            cap.capsules.attach("s-1").delete_snapshot(snapshot_id)
    for session_id in ("..", "."):
        with pytest.raises(CapsulateError, match="may not be"):
            cap.capsules.attach(session_id).destroy()
    assert api.calls == []
    cap.capsules.attach("s-1").delete_snapshot("v1.2..3")  # dots inside an id are fine
    cap.capsules.attach("%2e%2e").destroy()  # encoded again, so never a dot segment
    assert api.calls[0][1] == "/api/v1/sessions/s-1/snapshots/v1.2..3"
    assert api.calls[1][4] is not None and api.calls[1][1] == "/api/v1/sessions/%2e%2e"


def test_errors_carry_status_code_and_message():
    api = Api(lambda *a: (409, {"error": "human_in_control", "message": "A person holds the screen"}))
    box = client(api).capsules.attach("s-1")
    with pytest.raises(CapsulateError) as e:
        box.click(1, 1)
    assert e.value.is_human_in_control and e.value.status == 409 and "person" in str(e.value)

    def boom(request):
        raise httpx.ConnectError("refused")

    cap = Capsulate(KEY, base_url="https://api.example.test", team_id="t", http_client=httpx.Client(transport=httpx.MockTransport(boom)))
    with pytest.raises(CapsulateError) as e:
        cap.capsules.get("s-1")
    assert e.value.status == 0 and "Network error" in str(e.value)


def test_with_block_destroys_and_wait_until_active_polls():
    states = iter([{"sessionId": "s-1", "status": "CREATING"}, {"sessionId": "s-1", "status": "ACTIVE"}])

    def handler(m, p, b, r):
        if m == "DELETE":
            return httpx.Response(204)
        return 200, next(states)

    api = Api(handler)
    box = client(api).capsules.attach("s-1")
    box.data["status"] = "PENDING"
    with box.wait_until_active(interval=0.001) as b:
        assert b.status == "ACTIVE"
    assert [c[0] for c in api.calls] == ["GET", "GET", "DELETE"]


def test_wait_until_active_stops_on_a_terminal_state():
    api = Api(lambda *a: (200, {"sessionId": "s-1", "status": "ERROR"}))
    box = client(api).capsules.attach("s-1")
    box.data["status"] = "PENDING"
    with pytest.raises(CapsulateError, match="terminal state ERROR"):
        box.wait_until_active(interval=0.001)


def test_async_client_mirrors_the_sync_one():
    answers = iter([httpx.Response(202, json={"status": "CREATING", "retryAfterSec": 1}), httpx.Response(201, json=ACTIVE)])

    def handler(m, p, b, r):
        if p == "/api/v1/sessions":
            return next(answers)
        if p.endswith("/exec"):
            return 200, {"stdout": "ok", "exitCode": 0}
        return httpx.Response(204)

    api = Api(handler)
    slept = []

    async def fake_sleep(s):
        slept.append(s)

    async def main():
        async with aclient(api) as cap:
            cap._sleep = fake_sleep
            async with await cap.capsules.create("ubuntu") as box:
                out = await box.run("echo ok")
                assert out["stdout"] == "ok"

    asyncio.run(main())
    assert slept == [1.0]
    methods = [(c[0], c[1]) for c in api.calls]
    assert methods == [("POST", "/api/v1/sessions"), ("POST", "/api/v1/sessions"), ("POST", "/api/v1/sessions/s-1/exec"), ("DELETE", "/api/v1/sessions/s-1")]
    assert api.calls[0][4]["Idempotency-Key"] == api.calls[1][4]["Idempotency-Key"]


def test_async_team_lookup_and_decoding():
    def handler(m, p, b, r):
        if p == "/api/v1/teams":
            return 200, [{"id": "team-7"}]
        if p.endswith("/files"):
            return 200, {"contentB64": base64.b64encode("héllo".encode()).decode()}
        return 200, []

    api = Api(handler)

    async def main():
        cap = AsyncCapsulate(KEY, base_url="https://api.example.test", http_client=httpx.AsyncClient(transport=httpx.MockTransport(api)))
        await asyncio.gather(cap.capsules.list(), cap.capsules.list())  # one team lookup for both
        assert await cap.capsules.attach("s-1").read_text("/x") == "héllo"

    asyncio.run(main())
    paths = [c[1] for c in api.calls]
    assert paths.count("/api/v1/teams") == 1
    assert paths.count("/api/v1/teams/team-7/sessions/active") == 2


def test_an_api_key_launch_with_no_team_names_none_and_skips_the_team_lookup():
    # FEAT-34: the API launches into the key's own team, so the launch is one request.
    api = Api(lambda m, p, b, r: (200, [{"id": "team-x"}]) if p == "/api/v1/teams" else (201, ACTIVE))
    cap = client(api, team_id=None)
    cap.capsules.create("ubuntu", size="1c2g")
    assert [c[1] for c in api.calls] == ["/api/v1/sessions"]
    assert "teamId" not in api.calls[0][3]


def test_a_configured_or_explicit_team_is_still_sent_and_a_token_still_looks_it_up():
    api = Api(lambda m, p, b, r: (200, [{"id": "team-x"}]) if p == "/api/v1/teams" else (201, ACTIVE))
    cap = client(api)
    cap.capsules.create("ubuntu", team_id="team-arg")
    cap.capsules.create("ubuntu")
    assert [c[3]["teamId"] for c in api.calls] == ["team-arg", "team-1"]
    api.calls.clear()
    tok = Capsulate(token="eyJ.test", base_url="https://api.example.test", http_client=httpx.Client(transport=httpx.MockTransport(api)))
    tok.capsules.create("ubuntu")
    assert [c[1] for c in api.calls] == ["/api/v1/teams", "/api/v1/sessions"]
    assert api.calls[1][3]["teamId"] == "team-x"


def test_the_async_client_skips_the_team_lookup_for_an_api_key_too():
    api = Api(lambda m, p, b, r: (200, [{"id": "team-x"}]) if p == "/api/v1/teams" else (201, ACTIVE))

    async def go():
        async with aclient(api, team_id=None) as cap:
            await cap.capsules.create("ubuntu")

    asyncio.run(go())
    assert [c[1] for c in api.calls] == ["/api/v1/sessions"]
    assert "teamId" not in api.calls[0][3]
