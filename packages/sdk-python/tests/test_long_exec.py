"""Long commands (BUG-131): a command with a timeout past 90 s runs as a background job in the capsule.

The real-shell tests run the job scripts on this machine's /bin/sh, the way a Linux capsule runs them, with a fake API
whose exec runs the argv here: they prove the scripts start, wait for, read and clean up a job.
"""

import asyncio
import os
import re
import shutil
import signal
import subprocess
import time
from pathlib import Path

import httpx
import pytest
from fake import Api, P, aclient, client

from capsulate import CapsulateError
from capsulate import _exec as X

TS_LONGEXEC = Path(__file__).resolve().parents[2] / "sdk" / "src" / "longexec.ts"
POSIX = os.name == "posix" and shutil.which("setsid") is not None and Path("/bin/sh").exists()


def answer(head: str, out: str = "", err: str = "") -> dict:
    return {"stdout": f"capsulate-exec:{head}\n{out}", "stderr": err, "exitCode": 0}


def test_a_short_command_takes_one_call_and_the_client_waits_past_its_timeout():
    api = Api(lambda *a: (200, {"stdout": "ok\n", "stderr": "", "exitCode": 0, "durationMs": 5}))
    box = client(api, timeout=10).capsules.attach("s-1")
    assert box.exec(["make", "test"], timeout_sec=90)["stdout"] == "ok\n"
    assert api.routes() == [("POST", P + "/exec")]
    assert api.calls[0][3] == {"sessionId": "s-1", "cmd": ["make", "test"], "timeoutSec": 90}
    assert api.timeouts[0]["read"] == 120  # 90 s plus the 30 s margin, past the client's own 10 s


def test_a_gateway_524_on_one_call_says_what_happened():
    api = Api(lambda *a: httpx.Response(524, text="<html>A timeout occurred</html>"))
    box = client(api).capsules.attach("s-1")
    with pytest.raises(CapsulateError) as e:
        box.exec(["sleep", "80"], timeout_sec=85)
    assert e.value.status == 524
    assert "still running in the capsule" in str(e.value)


def test_a_windows_program_keeps_one_call_even_when_long():
    api = Api(lambda *a: (200, {"stdout": "", "stderr": "", "exitCode": 0}))
    box = client(api).capsules.attach("s-1")
    box.exec(["powershell.exe", "-Command", "Start-Sleep 200"], timeout_sec=300)
    box.exec(["C:\\tools\\build.exe"], timeout_sec=300)
    assert [c[3]["cmd"][0] for c in api.calls] == ["powershell.exe", "C:\\tools\\build.exe"]


def test_a_long_command_starts_waits_reads_and_cleans_up():
    seen = []

    def handler(m, p, b, r):
        argv = b["cmd"]
        seen.append(argv)
        if argv[:2] == ["/bin/sh", "-c"] and "started" in argv[2] and argv[2].startswith("# capsulate"):
            return 200, answer("started")
        if argv[0] == "/bin/sh" and argv[1].endswith("/poll"):
            if len([a for a in seen if a[1].endswith("/poll")]) == 1:
                return 200, answer("running")
            return 200, answer("done:3", "built\n", "warn\n")
        if argv[:2] == ["rm", "-rf"]:
            return 200, {"stdout": "", "stderr": "", "exitCode": 0}
        raise AssertionError(argv)

    api = Api(handler)
    box = client(api).capsules.attach("s-1")
    res = box.exec(["make", "all"], timeout_sec=300, stdin="input", cwd="/src")
    assert res["exitCode"] == 3 and res["stdout"] == "built\n" and res["stderr"] == "warn\n"
    start, poll1, poll2, rm = (c[3] for c in api.calls)
    job = start["cmd"][4]
    assert re.fullmatch(r"/tmp/capsulate-exec-[0-9a-f]{20}", job)
    assert start["cmd"][0:2] == ["/bin/sh", "-c"] and start["cmd"][5:] == ["1", "make", "all"]
    assert start["cmd"][2].splitlines()[0] == "# capsulate, long command in the background: make all"
    assert start["stdin"] == "input" and start["cwd"] == "/src" and start["timeoutSec"] == 30
    assert poll1["cmd"] == ["/bin/sh", f"{job}/poll", "60", "0"] and poll1["timeoutSec"] == 75
    assert rm["cmd"] == ["rm", "-rf", job]
    assert all(t["read"] <= 120 for t in api.timeouts)  # every call stays inside the edge's limit


def test_the_wait_rides_out_a_deploy_and_a_json_404_is_not_asked_again():
    polls = []

    def handler(m, p, b, r):
        argv = b["cmd"]
        if argv[0] == "/bin/sh" and argv[1] == "-c":
            return 200, answer("started")
        if argv[1].endswith("/poll"):
            polls.append(1)
            if len(polls) == 1:
                return httpx.Response(524, text="timeout")
            if len(polls) == 2:
                return httpx.Response(404, text="404 page not found\n")  # the edge with no route (BUG-135)
            if len(polls) == 3:
                return httpx.Response(502, json={"error": "node_unreachable"})
            return 200, answer("done:0", "ok\n")
        return 200, {}

    api = Api(handler)
    cap = client(api)
    slept = []
    cap._sleep = slept.append
    assert cap.capsules.attach("s-1").exec(["deploy"], timeout_sec=200)["stdout"] == "ok\n"
    assert slept == [2.0, 4.0, 6.0]

    gone = Api(lambda m, p, b, r: (200, answer("started")) if b["cmd"][1] == "-c" else (404, {"error": "not_found"}))
    with pytest.raises(CapsulateError, match="Lost contact") as e:
        client(gone).capsules.attach("s-1").exec(["deploy"], timeout_sec=200)
    assert e.value.status == 404 and "/tmp/capsulate-exec-" in str(e.value)


def test_the_wait_gives_up_after_its_attempts():
    api = Api(lambda m, p, b, r: (200, answer("started")) if b["cmd"][1] == "-c" else httpx.Response(503, text="busy"))
    with pytest.raises(CapsulateError, match="Lost contact"):
        client(api).capsules.attach("s-1").exec(["deploy"], timeout_sec=200)
    assert len(api.calls) == 1 + X.POLL_ATTEMPTS


def test_a_failed_starter_is_probed_before_the_command_runs_any_other_way():
    def started_anyway(m, p, b, r):
        argv = b["cmd"]
        if argv[1] == "-c" and argv[2].startswith("# capsulate"):
            return httpx.Response(502, json={"error": "exec_failed"})
        if argv[1] == "-c":
            return 200, answer("started")  # the probe: the job folder is there
        if argv[1].endswith("/poll"):
            return 200, answer("done:0", "hi\n")
        return 200, {}

    api = Api(started_anyway)
    assert client(api).capsules.attach("s-1").exec(["job"], timeout_sec=120)["stdout"] == "hi\n"
    assert sum(1 for c in api.calls if c[3]["cmd"][0] == "job") == 0  # never run twice

    absent = Api(lambda m, p, b, r: httpx.Response(502, json={"error": "exec_failed"}) if "# capsulate" in b["cmd"][2] else (200, answer("absent")))
    with pytest.raises(CapsulateError) as e:
        client(absent).capsules.attach("s-1").exec(["job"], timeout_sec=120)
    assert e.value.status == 502

    no_setsid = Api(lambda m, p, b, r: (200, answer("nosetsid")) if b["cmd"][0] == "/bin/sh" else (200, {"stdout": "one call\n", "exitCode": 0}))
    assert client(no_setsid).capsules.attach("s-1").exec(["job"], timeout_sec=120)["stdout"] == "one call\n"
    assert no_setsid.calls[-1][3] == {"sessionId": "s-1", "cmd": ["job"], "timeoutSec": 120}


def test_the_async_client_runs_long_commands_too():
    def handler(m, p, b, r):
        if b["cmd"][1] == "-c":
            return 200, answer("started")
        if b["cmd"][1].endswith("/poll"):
            return 200, answer("done:0", "async\n")
        return 200, {}

    async def go():
        async with aclient(Api(handler)) as cap:
            return await cap.capsules.attach("s-1").exec(["x"], timeout_sec=95)

    assert asyncio.run(go())["stdout"] == "async\n"


def test_the_scripts_are_those_of_the_typescript_sdk():
    if not TS_LONGEXEC.exists():
        pytest.skip("the TypeScript SDK is not beside this package")
    ts = TS_LONGEXEC.read_text(encoding="utf-8")

    def const(name: str) -> str:
        m = re.search(r"const " + name + r" = `(.*?)`;", ts, re.S)
        assert m, name
        return m.group(1)

    poll = const("POLL_SCRIPT").replace("${HEADER}", "capsulate-exec:")
    start = const("START_SCRIPT").replace("${HEADER}", "capsulate-exec:").replace("${POLL_SCRIPT}", poll)
    assert X._POLL_SCRIPT == poll
    assert X._START_SCRIPT == start


# ---- the scripts on a real shell ----


def shell_api(on_poll=None):
    """An API whose exec runs the argv on this machine, as a Linux capsule would."""

    def handler(m, p, b, r):
        argv = b["cmd"]
        if on_poll and len(argv) > 1 and argv[1].endswith("/poll"):
            on_poll(argv[1].rsplit("/", 1)[0])
        out = subprocess.run(argv, input=b.get("stdin"), cwd=b.get("cwd"), capture_output=True, text=True, timeout=b["timeoutSec"] + 5)
        return 200, {"stdout": out.stdout, "stderr": out.stderr, "exitCode": out.returncode, "durationMs": 1}

    return Api(handler)


def stop_job(job: str) -> None:
    try:
        os.killpg(int(Path(job, "pid").read_text()), signal.SIGKILL)
    except (OSError, ValueError):
        pass
    shutil.rmtree(job, ignore_errors=True)


needs_shell = pytest.mark.skipif(not POSIX, reason="needs /bin/sh and setsid")


@needs_shell
def test_a_real_job_runs_to_its_exit_code_with_stdin_and_its_folder_is_removed(monkeypatch, tmp_path):
    monkeypatch.setattr(X, "POLL_WAIT_MAX_SEC", 1)
    api = shell_api()
    box = client(api).capsules.attach("s-1")
    script = "read line; sleep 1.5; echo \"got $line in $(pwd)\"; echo oops >&2; exit 7"
    res = box.exec(["/bin/sh", "-c", script], timeout_sec=91, stdin="hello\n", cwd=str(tmp_path))
    assert res["exitCode"] == 7
    assert res["stdout"] == f"got hello in {tmp_path}\n"
    assert res["stderr"] == "oops\n"
    job = api.calls[0][3]["cmd"][4]
    assert len([c for c in api.calls if c[3]["cmd"][1].endswith("/poll")]) >= 2
    assert not Path(job).exists()


@needs_shell
def test_a_real_job_past_its_timeout_returns_the_output_so_far_and_its_folder(monkeypatch):
    monkeypatch.setattr(X, "POLL_WAIT_MAX_SEC", 1)
    api = shell_api()
    cap = client(api)
    box = cap.capsules.attach("s-1")
    reads = []

    def first_read_then_late():
        reads.append(1)
        return 1000.0 if len(reads) == 1 else 1090.5  # after the start, under a second of the timeout is left

    cap._clock = first_read_then_late
    try:
        res = box.exec(["/bin/sh", "-c", "echo early; sleep 30"], timeout_sec=91)
        job = res.get("outputDir")
        assert res["timedOut"] is True and res["exitCode"] == -1
        assert res["stdout"] == "early\n"
        assert job and Path(job).is_dir()
    finally:
        stop_job(api.calls[0][3]["cmd"][4])


@needs_shell
def test_a_real_job_that_is_killed_says_so(monkeypatch):
    monkeypatch.setattr(X, "POLL_WAIT_MAX_SEC", 1)

    killed = []

    def kill(job: str) -> None:
        # Kill once, and only after the command printed its first line: the pid file is written before the command
        # runs, so a kill on the pid file alone can land before "before" is out (seen under load).
        if killed:
            return
        out = Path(job, "out")
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and not (Path(job, "pid").exists() and out.exists() and out.read_text()):
            time.sleep(0.02)
        os.killpg(int(Path(job, "pid").read_text()), signal.SIGKILL)
        killed.append(job)

    api = shell_api(on_poll=kill)
    job = None
    try:
        res = client(api).capsules.attach("s-1").exec(["/bin/sh", "-c", "echo before; sleep 30"], timeout_sec=91)
        job = api.calls[0][3]["cmd"][4]
        assert res["exitCode"] == -1 and res["stdout"] == "before\n"
        assert "killed" in res["stderr"]
        assert not Path(job).exists()
    finally:
        if job:
            stop_job(job)
