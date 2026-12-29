"""Every call the SDK makes lands on a route the API documents (docs/api/openapi.yaml), with the method it documents."""

import asyncio
import re
from pathlib import Path

import pytest
from fake import Api, aclient, client

yaml = pytest.importorskip("yaml")

SPEC = Path(__file__).resolve().parents[3] / "docs" / "api" / "openapi.yaml"

RICH = {
    "ok": True,
    "sessionId": "s-1",
    "status": "succeeded",
    "templateId": "ubuntu",
    "matches": [{"cx": 10, "cy": 20, "role": "push button", "name": "Save"}],
    "count": 1,
    "found": True,
    "element": {"cx": 10, "cy": 20},
    "askId": "a-1",
    "id": "x-1",
    "runId": "r-1",
    "control": {"state": "free", "version": 1},
    "stdout": "",
    "stderr": "",
    "exitCode": 0,
    "contentB64": "",
    "events": [],
    "recordings": [],
    "snapshots": [],
    "items": [],
}


#: Served by the API (services/bff/src/demos.ts and recordings.ts) and called by the TypeScript SDK too, but missing
#: from openapi.yaml. When the document gains one, drop it here: the test fails until then.
SERVED_NOT_DOCUMENTED = {
    ("GET", "/api/v1/demos/d-1"),
    ("PATCH", "/api/v1/demos/d-1"),
    ("DELETE", "/api/v1/recordings/rec-1"),
}


def documented():
    if not SPEC.exists():
        pytest.skip("docs/api/openapi.yaml is not beside this package")
    spec = yaml.safe_load(SPEC.read_text(encoding="utf-8"))
    routes = []
    for path, ops in spec["paths"].items():
        pattern = re.sub(r"\\\{[^/]+?\\\}", "[^/]+", re.escape(path))
        if path.endswith("/files/{path}"):
            pattern = pattern[: -len("[^/]+")] + ".+"
        for method in ops:
            if method in ("get", "post", "put", "patch", "delete"):
                routes.append((method.upper(), re.compile("^/api/v1" + pattern + "$")))
    return routes


def every_call(cap):
    box = cap.capsules.attach("s-1")
    box.data.update({"templateId": "ubuntu", "size": "2c4g", "teamId": "team-1"})
    yield lambda: cap.capsules.create("ubuntu", screen="1920x1080", record=False, receipt=True, timezone="Europe/Istanbul")
    yield lambda: cap.capsules.get("s-1")
    yield lambda: cap.capsules.list()
    yield lambda: cap.capsules.history()
    yield lambda: cap.capsules.destroy("s-1")
    yield lambda: cap.capsules.suspend("s-1")
    yield lambda: cap.capsules.resume("s-1")
    yield lambda: cap.limits()
    # the capsule: lifecycle, commands, files
    yield box.refresh
    yield box.usage
    yield box.suspend
    yield box.resume
    yield lambda: box.run("echo hi")
    yield lambda: box.read_file("/etc/hostname")
    yield lambda: box.write_file("/tmp/x", b"x")
    yield lambda: box.set_env({"A": "1"})
    # the screen
    yield lambda: box.screenshot(format="jpeg")
    yield lambda: box.click(1, 2)
    yield lambda: box.move(1, 2)
    yield lambda: box.scroll(1, 2, 0, 3)
    yield lambda: box.drag(1, 2, 3, 4)
    yield lambda: box.stroke([(1, 2), (3, 4)], smooth=True)
    yield lambda: box.pen(path=[(1, 2), (3, 4)])
    yield lambda: box.type("hello")
    yield lambda: box.key("ctrl+s")
    yield lambda: box.touch("tap", x=1, y=2)
    yield lambda: box.capture_audio(1)
    yield lambda: box.play_to_mic(b"RIFF")
    # deep computer use
    yield lambda: box.ui_tree(max_depth=3)
    yield lambda: box.find_element({"name": "Save"})
    yield lambda: box.wait_element({"name": "Save"}, timeout_ms=1000)
    yield lambda: box.ocr()
    yield lambda: box.pixel(1, 2)
    yield lambda: box.menus()
    yield box.clipboard
    yield lambda: box.set_clipboard("x")
    yield box.windows
    yield lambda: box.focus_window(title="Editor")
    yield box.screen_info
    yield lambda: box.set_screen_size((1280, 800))
    yield lambda: box.element_action("invoke", {"name": "Save"})
    yield lambda: box.set_value({"name": "Search"}, "cats")
    yield lambda: box.window_action("maximize", title="Editor")
    yield lambda: box.open("https://example.com")
    yield lambda: box.wait_for("idle")
    yield lambda: box.run_actions([{"do": "click", "x": 1, "y": 2}])
    yield lambda: box.locate({"name": "Save"})
    yield lambda: box.find_and_click({"name": "Save"}, wait_ms=500)
    yield lambda: box.click_text("Save")
    yield lambda: box.fill_by_name("Search", "cats")
    yield lambda: box.verify({"name": "Save"})
    # the browser and the phone
    yield lambda: box.browser.open("https://example.com")
    yield lambda: box.browser.navigate("https://example.com")
    yield lambda: box.browser.tabs()
    yield lambda: box.browser.snapshot(interactive=True)
    yield lambda: box.browser.click(ref="e3")
    yield lambda: box.browser.fill("cats", selector="input[name=q]", submit=True)
    yield lambda: box.browser.select("Two", text="Number")
    yield lambda: box.browser.press("Enter")
    yield lambda: box.browser.scroll(dy=400)
    yield lambda: box.browser.wait(text="Done")
    yield lambda: box.browser.text()
    yield lambda: box.browser.eval("document.title")
    yield lambda: box.browser.screenshot()
    yield lambda: box.phone.screenshot()
    yield lambda: box.phone.tap(1, 2)
    yield lambda: box.phone.long_press(1, 2)
    yield lambda: box.phone.swipe(1, 2, 3, 4)
    yield lambda: box.phone.stroke([(1, 2), (3, 4)])
    yield lambda: box.phone.type("hi")
    yield lambda: box.phone.key("ENTER")
    yield box.phone.back
    yield box.phone.home
    yield box.phone.recents
    yield lambda: box.phone.ui_tree()
    yield lambda: box.phone.find_element({"text": "OK"})
    yield lambda: box.phone.wait_element({"text": "OK"})
    yield lambda: box.phone.element_action("click", {"text": "OK"})
    yield lambda: box.phone.tap_element({"text": "OK"})
    yield box.phone.screen_info
    yield lambda: box.phone.set_screen("1080x2400")
    # live: who drives, handoff, asking, narration, links
    yield box.control
    yield lambda: box.take_control()
    yield lambda: box.release_control()
    yield lambda: box.set_pace("human")
    yield lambda: box.set_visible(True)
    yield lambda: box.set_care("careful")
    yield lambda: box.wait_control(version=1, timeout_sec=5)
    yield lambda: box.wait_for_handback(timeout=5)
    yield lambda: box.handoff("Please sign in", wait=False)
    yield lambda: box.ask("Ship it?", ["yes", "no"], wait=False)
    yield lambda: box.get_ask("a-1")
    yield lambda: box.answer_ask("a-1", "yes")
    yield lambda: box.cancel_ask("a-1")
    yield lambda: box.say("Opening the editor")
    yield lambda: box.console_link()
    yield box.revoke_console_links
    # proof, undo, checkpoints
    yield box.trace
    yield box.result
    yield box.changes
    yield lambda: box.report(artifacts=["/tmp/out.txt"])
    yield lambda: box.checkpoint("before")
    yield box.checkpoints
    yield lambda: box.delete_snapshot("snap-1")
    yield lambda: box.rollback("snap-1", destroy_current=False)
    yield lambda: box.undo()
    # volumes, sharing, ports, recordings, lessons
    yield box.volumes
    yield lambda: box.attach_volume("v-1", mount_path="/data")
    yield lambda: box.detach_volume("v-1")
    yield lambda: box.share([{"email": "a@example.test", "permission": "view"}])
    yield box.guests
    yield box.spectate
    yield lambda: box.forward_port(8080)
    yield lambda: box.remove_port(31001)
    yield box.recordings
    yield lambda: box.start_recording(fps=10)
    yield box.stop_recording
    yield box.recording_status
    yield lambda: box.download_recording("rec-1")
    yield box.lesson
    yield box.destroy
    # team resources
    yield cap.teams.list
    yield lambda: cap.teams.members()
    yield lambda: cap.teams.balance()
    yield lambda: cap.billing.balance()
    yield cap.billing.pricing
    yield lambda: cap.billing.availability("ubuntu")
    yield lambda: cap.api_keys.list()
    yield lambda: cap.api_keys.create("ci", ["sessions:write"])
    yield lambda: cap.api_keys.revoke("k-1")
    yield cap.catalog.list
    yield cap.bundles.list
    yield lambda: cap.templates.list()
    yield lambda: cap.templates.delete({"id": "snap-1", "sessionId": "s-1"})
    yield lambda: cap.volumes.create("data", 10)
    yield lambda: cap.volumes.list()
    yield lambda: cap.volumes.get("v-1")
    yield lambda: cap.volumes.delete("v-1")
    yield lambda: cap.volumes.attach("s-1", "v-1")
    yield lambda: cap.volumes.detach("s-1", "v-1")
    yield lambda: cap.sharing.guests("s-1")
    yield lambda: cap.sharing.set_permission("g-1", "control")
    yield lambda: cap.sharing.remove("g-1")
    yield lambda: cap.recordings.list()
    yield lambda: cap.recordings.delete("rec-1")
    yield lambda: cap.recordings.policy()
    yield lambda: cap.recordings.team_switch()
    yield lambda: cap.recordings.set_team_switch(True)
    yield lambda: cap.demos.create("Try it", template_id="ubuntu-desktop")
    yield lambda: cap.demos.list()
    yield lambda: cap.demos.get("d-1")
    yield lambda: cap.demos.update("d-1", name="Renamed")
    yield lambda: cap.demos.delete("d-1")
    yield lambda: cap.demos.sessions("d-1")
    yield lambda: cap.webhooks.list()
    yield lambda: cap.webhooks.create("https://hooks.example.test/x", events=["run.finished"])
    yield lambda: cap.webhooks.delete("w-1")
    yield lambda: cap.webhooks.rotate_secret("w-1")
    yield lambda: cap.webhooks.test("w-1")
    yield lambda: cap.webhooks.deliveries("w-1")
    # skills, runs, inbox, lessons
    yield lambda: cap.skills.list(q="invoice")
    yield lambda: cap.skills.get("invoice")
    yield lambda: cap.skills.create(name="invoice", skill_md="---\nname: invoice\n---\n")
    yield lambda: cap.skills.add_version("invoice", skill_md="---\nname: invoice\n---\n")
    yield lambda: cap.skills.versions("invoice")
    yield lambda: cap.skills.version("invoice", 2)
    yield lambda: cap.skills.approve("invoice", 2)
    yield lambda: cap.skills.reject("invoice", 2)
    yield lambda: cap.skills.rollback("invoice", 1)
    yield lambda: cap.skills.environment("invoice", "s-1", setup="apt-get install -y x")
    yield lambda: cap.skills.rehearse("invoice", 2)
    yield lambda: cap.skills.update("invoice", status="archived")
    yield lambda: cap.skills.set_weekly("invoice", True)
    yield lambda: cap.skills.delete("invoice")
    yield lambda: cap.skills.export("invoice")
    yield lambda: cap.skills.file("invoice", "scripts/run.sh")
    yield lambda: cap.skills.import_(b"PK")
    yield lambda: cap.runs.start(session_id="s-1", skill="invoice", inputs={"n": 1})
    yield lambda: cap.runs.get("r-1")
    yield lambda: cap.runs.wait("r-1")
    yield lambda: cap.runs.answer("r-1", {"hex": "#fff"})
    yield lambda: cap.runs.retry("r-1")
    yield lambda: cap.runs.skip("r-1")
    yield lambda: cap.runs.fix("r-1", [{"do": "click", "x": 1, "y": 2}])
    yield lambda: cap.runs.cancel("r-1")
    yield lambda: cap.runs.list(skill="invoice")
    yield lambda: cap.runs.task("Sum the invoices", model={"provider": "anthropic", "key": "ANTHROPIC_KEY"}, session_id="s-1")
    yield lambda: cap.runs.models()
    yield lambda: cap.runs.reply("r-1", "Economy")
    yield lambda: cap.inbox.list()
    yield lambda: cap.lessons.start("s-1", "File an invoice")
    yield lambda: cap.lessons.get("l-1")
    yield lambda: cap.lessons.on_capsule("s-1")
    yield lambda: cap.lessons.list()
    yield lambda: cap.lessons.note("l-1", "this is the total")
    yield lambda: cap.lessons.pause("l-1")
    yield lambda: cap.lessons.resume("l-1")
    yield lambda: cap.lessons.finish("l-1")
    yield lambda: cap.lessons.discard("l-1")
    yield lambda: cap.lessons.add_audio("l-1", b"\x1a\x45", part=1, seq=0)
    yield lambda: cap.lessons.events("l-1")
    yield lambda: cap.lessons.digest("l-1")
    yield lambda: cap.lessons.frame("l-1", 3)
    yield lambda: cap.lessons.draft("l-1", skill="invoice")


def handler(m, p, b, r):
    if m == "POST" and p in ("/api/v1/sessions", "/api/v1/sessions/s-1/undo"):
        return 201, {**RICH, "status": "ACTIVE", "capsule": {"sessionId": "s-2", "status": "ACTIVE"}}
    if p.endswith("/control"):
        return 200, {"state": "free", "version": 1}
    if "/ask/" in p and m == "GET":
        return 200, {**RICH, "status": "answered"}
    return 200, RICH


def test_every_call_is_a_documented_route():
    routes = documented()
    api = Api(handler)
    cap = client(api)
    calls = list(every_call(cap))
    for call in calls:
        call()
    assert len(api.calls) >= len(calls)
    unknown = {(m, p) for m, p in api.routes() if not any(m == rm and rx.match(p) for rm, rx in routes)}
    assert unknown == SERVED_NOT_DOCUMENTED


def test_the_async_client_makes_the_same_calls():
    sync_api = Api(handler)
    for call in every_call(client(sync_api)):
        call()

    async def go():
        api = Api(handler)
        cap = aclient(api)
        for call in every_call(cap):
            await call()
        return api

    async_api = asyncio.run(go())
    assert async_api.routes() == sync_api.routes()
    assert [c[3] for c in async_api.calls] == [c[3] for c in sync_api.calls]
