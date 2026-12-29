"""What the SDK does beyond sending a call: errors, waits, retries, find-act-verify, handoff, runs, rollback and undo."""

import asyncio
import base64
import hashlib
import hmac

import httpx
import pytest
from fake import ACTIVE, Api, Clock, P, aclient, client

from capsulate import CapsulateError, WebhookVerificationError, verify_webhook

# ---- transport ----


def test_errors_carry_retry_after_and_the_suggestion():
    api = Api(lambda *a: httpx.Response(429, headers={"Retry-After": "7"}, json={"error": "rate_limited", "message": "Too many launches"}))
    with pytest.raises(CapsulateError) as e:
        client(api).capsules.get("s-1")
    assert e.value.status == 429 and e.value.retry_after_sec == 7 and e.value.code == "rate_limited"

    refusal = {"error": "no_capacity", "message": "No capacity in fsn1", "suggestion": "Try region hel1"}
    api = Api(lambda *a: (409, refusal))
    with pytest.raises(CapsulateError) as e:
        client(api).capsules.get("s-1")
    assert "No capacity in fsn1" in str(e.value) and "Try region hel1" in str(e.value)
    assert e.value.suggestion == "Try region hel1"


def test_a_network_failure_is_status_zero_and_says_the_client_stopped_waiting():
    def drop(request):
        raise httpx.ReadTimeout("timed out", request=request)

    cap = client(Api(lambda *a: (200, {})))
    cap._http = httpx.Client(transport=httpx.MockTransport(drop))
    with pytest.raises(CapsulateError) as e:
        cap.capsules.get("s-1")
    assert e.value.status == 0
    assert "the client stopped waiting" in str(e.value)


def test_downloads_come_back_as_bytes():
    api = Api(lambda *a: httpx.Response(200, content=b"\x1a\x45\xdf\xa3webm", headers={"Content-Type": "video/webm"}))
    box = client(api).capsules.attach("s-1")
    assert box.download_recording("rec-1") == b"\x1a\x45\xdf\xa3webm"
    assert api.calls[0][4]["Accept"] == "*/*"


# ---- launch, rollback, undo ----


def test_launch_sends_the_newer_options():
    api = Api(lambda *a: (201, ACTIVE))
    client(api).capsules.create(
        "ubuntu-desktop",
        bundle="web-dev",
        skill="invoice",
        skill_version=3,
        record=False,
        record_fps=12,
        receipt=True,
        timezone="Europe/Istanbul",
        locale="tr_TR.UTF-8",
        keyboard="tr",
        screen=(1920, 1080),
        egress={"allow": ["pypi.org"]},
    )
    body = api.calls[0][3]
    assert body == {
        "teamId": "team-1",
        "templateId": "ubuntu-desktop",
        "bundleId": "web-dev",
        "skill": "invoice",
        "skillVersion": 3,
        "record": False,
        "recordFps": 12,
        "receipt": True,
        "timezone": "Europe/Istanbul",
        "locale": "tr_TR.UTF-8",
        "keyboard": "tr",
        "screen": {"width": 1920, "height": 1080},
        "egress": {"allow": ["pypi.org"]},
    }


def test_rollback_launches_from_the_checkpoint_asks_again_while_creating_and_destroys_the_old_one():
    answers = iter([(202, {"status": "CREATING", "retryAfterSec": 3}), (201, {**ACTIVE, "sessionId": "s-2"}), (200, {}), (200, {})])
    api = Api(lambda *a: next(answers))
    box = client(api).capsules.attach("s-1")
    box.data.update({"templateId": "ubuntu", "size": "2c4g", "teamId": "team-1"})
    fresh = box.rollback("snap-1", idempotency_key="rb-1")
    assert fresh.id == "s-2"
    assert api.routes() == [("POST", "/api/v1/sessions"), ("POST", "/api/v1/sessions"), ("DELETE", P)]
    assert api.calls[0][3] == {"snapshotId": "snap-1", "templateId": "ubuntu", "size": "2c4g", "teamId": "team-1"}
    assert api.calls[0][4]["Idempotency-Key"] == api.calls[1][4]["Idempotency-Key"] == "rb-1"


def test_undo_returns_the_fresh_capsule():
    api = Api(lambda *a: (201, {"sessionId": "s-9", "capsule": {"status": "ACTIVE", "templateId": "ubuntu"}, "resultUrl": "https://x/r"}))
    fresh = client(api).capsules.attach("s-1").undo()
    assert (fresh.id, fresh.status, fresh.result_url) == ("s-9", "ACTIVE", "https://x/r")
    assert api.routes() == [("POST", P + "/undo")]
    assert api.calls[0][4]["Idempotency-Key"]


def test_a_rollback_still_creating_at_the_deadline_names_the_call_and_its_key():
    cap = client(Api(lambda *a: (202, {"status": "CREATING"})))
    cap._clock = Clock(step=50)
    box = cap.capsules.attach("s-1")
    with pytest.raises(CapsulateError, match=r'rollback again with idempotency_key="rb-2"'):
        box.rollback("snap-1", idempotency_key="rb-2", create_timeout=120)


def test_templates_delete_goes_through_the_capsule_it_was_saved_from():
    def handler(m, p, b, r):
        if p.endswith("/templates"):
            return 200, [{"id": "snap-1", "sessionId": "s-old", "name": "known-good"}]
        return 200, {"status": "deleted"}

    api = Api(handler)
    cap = client(api)
    cap.templates.delete({"id": "snap-1", "sessionId": "s-old"})
    cap.templates.delete("snap-1")
    assert api.routes() == [
        ("DELETE", "/api/v1/sessions/s-old/snapshots/snap-1"),
        ("GET", "/api/v1/teams/team-1/templates"),
        ("DELETE", "/api/v1/sessions/s-old/snapshots/snap-1"),
    ]
    with pytest.raises(CapsulateError, match="no saved template snap-9") as e:
        cap.templates.delete("snap-9")
    assert e.value.status == 404


# ---- find, act, verify ----


def test_find_and_click_clicks_the_centre_and_fill_by_name_types():
    def handler(m, p, b, r):
        if p.endswith("/find_element"):
            return 200, {"backend": "atspi", "count": 1, "matches": [{"cx": 101.6, "cy": 52, "role": "text", "name": "Search"}]}
        return 200, {"ok": True}

    api = Api(handler)
    box = client(api).capsules.attach("s-1")
    el = box.find_and_click({"role": "push button", "name": "Save"})
    assert el["name"] == "Search"
    box.fill_by_name("Search", "cats")
    box.click_text("OK")
    assert api.routes() == [("POST", P + s) for s in ("/find_element", "/click", "/find_element", "/click", "/type", "/find_element", "/click")]
    assert api.calls[1][3] == {"sessionId": "s-1", "x": 101, "y": 52, "button": "left", "count": 1}
    assert api.calls[2][3]["selector"] == {"name": "Search", "role": "text"}
    assert api.calls[3][3]["count"] == 3
    assert api.calls[4][3] == {"sessionId": "s-1", "text": "cats"}
    assert api.calls[5][3]["selector"] == {"text": "OK"}


def test_locate_says_when_nothing_matches():
    answers = {"/find_element": {"backend": "atspi", "count": 0, "matches": []}, "/wait_element": {"found": False}}
    api = Api(lambda m, p, b, r: (200, answers["/" + p.rsplit("/", 1)[1]]))
    box = client(api).capsules.attach("s-1")
    with pytest.raises(CapsulateError, match="element not found") as e:
        box.find_and_click({"name": "Save"})
    assert e.value.status == 404 and e.value.is_not_found
    with pytest.raises(CapsulateError, match="within 500 ms"):
        box.locate({"name": "Save"}, wait_ms=500)
    assert box.verify({"name": "Save"}) is False

    none = Api(lambda *a: (200, {"backend": "none", "count": 0, "matches": []}))
    with pytest.raises(CapsulateError, match="no accessibility backend"):
        client(none).capsules.attach("s-1").locate({"name": "Save"})


# ---- live: handoff and ask ----


def test_handoff_waits_for_the_person_and_brings_back_their_note():
    def handler(m, p, b, r):
        if p.endswith("/control/handoff"):
            return 200, {"control": {"state": "human", "version": 4}, "emailed": True, "link": "https://capsulate.dev/h/x"}
        if p.endswith("/control"):
            return 200, {"state": "human", "version": 4}
        if p.endswith("/control/wait"):
            return 200, {"changed": True, "control": {"state": "free", "version": 5, "note": "Signed in"}}
        raise AssertionError(p)

    api = Api(handler)
    shown = []
    res = client(api).capsules.attach("s-1").handoff("Please sign in, then hand it back", on_handoff=shown.append)
    assert res["handedBack"] is True and res["note"] == "Signed in"
    assert res["emailed"] is True and res["link"] == "https://capsulate.dev/h/x"
    assert shown and shown[0]["link"] == "https://capsulate.dev/h/x"
    assert api.calls[0][3] == {"note": "Please sign in, then hand it back"}
    assert api.calls[2][2] == {"version": "4", "timeout": "25"}


def test_wait_for_handback_gives_up_at_its_timeout():
    api = Api(lambda m, p, b, r: (200, {"state": "human", "version": 1}) if p.endswith("/control") else (200, {"changed": False}))
    cap = client(api)
    cap._clock = Clock(step=30)
    res = cap.capsules.attach("s-1").wait_for_handback(timeout=40)
    assert res["handedBack"] is False and res["control"]["state"] == "human"


def test_ask_waits_for_the_tap():
    def handler(m, p, b, r):
        if m == "POST" and p.endswith("/ask"):
            return 200, {"askId": "a-1", "status": "open", "link": "https://capsulate.dev/a/x", "emailed": True}
        if p.endswith("/ask/a-1"):
            return 200, {"askId": "a-1", "status": "open"}
        if p.endswith("/ask/a-1/wait"):
            return 200, {"ask": {"askId": "a-1", "status": "answered", "answer": "Ship"}}
        raise AssertionError(p)

    api = Api(handler)
    res = client(api).capsules.attach("s-1").ask("Ship the release?", ["Ship", "Wait"], ttl_sec=600)
    assert res["status"] == "answered" and res["answer"] == "Ship"
    assert api.calls[0][3] == {"question": "Ship the release?", "options": ["Ship", "Wait"], "ttlSec": 600}


# ---- the browser and the phone ----


def test_browser_verbs_send_their_fields_and_return_the_result():
    api = Api(lambda *a: (200, {"ok": True, "result": {"filled": {"ref": "e3"}, "chars": 4}}))
    box = client(api).capsules.attach("s-1")
    assert box.browser.fill("cats", ref="e3", submit=True)["chars"] == 4
    box.browser.click({"text": "Search"})
    with pytest.raises(ValueError, match="name the element"):
        box.browser.click()
    assert api.calls[0][1] == P + "/browser/fill"
    assert api.calls[0][3] == {"ref": "e3", "value": "cats", "submit": True}
    assert api.calls[1][3] == {"text": "Search"}


def test_the_phone_waits_while_it_boots_and_not_on_a_refusal():
    answers = iter([httpx.Response(503, headers={"Retry-After": "5"}, json={"error": "phone_not_ready"}), (200, {"ok": True})])
    api = Api(lambda *a: next(answers))
    cap = client(api)
    slept = []
    cap._sleep = slept.append
    cap.capsules.attach("s-1").phone.tap(10, 20)
    assert slept == [5]
    assert api.calls[0][3] == {"sessionId": "s-1", "surface": "android", "x": 10, "y": 20, "button": "left", "count": 1}

    refused = Api(lambda *a: (409, {"error": "no_phone", "message": "This capsule has no phone"}))
    with pytest.raises(CapsulateError, match="no phone"):
        client(refused).capsules.attach("s-1").phone.home()
    assert len(refused.calls) == 1


# ---- skills and runs ----


def test_runs_wait_keeps_every_step_and_rides_out_a_dropped_poll():
    answers = iter(
        [
            (200, {"runId": "r-1", "status": "running", "done": 1, "steps": [{"i": 0}]}),
            httpx.Response(502, text="Bad Gateway"),
            (200, {"runId": "r-1", "status": "running", "done": 1, "steps": []}),
            (200, {"runId": "r-1", "status": "needs_input", "done": 2, "steps": [{"i": 1}], "waiting": {"question": "Colour?"}}),
        ]
    )
    api = Api(lambda *a: next(answers))
    cap = client(api)
    slept = []
    cap._sleep = slept.append
    seen = []
    run = cap.runs.wait("r-1", on_progress=seen.append)
    assert run["status"] == "needs_input" and run["steps"] == [{"i": 0}, {"i": 1}]
    assert slept == [0.5] and len(seen) == 2
    assert [c[2] for c in api.calls] == [{"waitMs": "25000"}, {"waitMs": "25000", "after": "1"}, {"waitMs": "25000", "after": "1"}, {"waitMs": "25000", "after": "1"}]


def test_skills_save_adds_a_version_when_the_name_is_taken():
    def handler(m, p, b, r):
        if p == "/api/v1/skills":
            return 409, {"error": "skill_exists", "message": "A skill by that name exists"}
        return 201, {"id": "skl_1", "name": "invoice", "version": 2}

    api = Api(handler)
    md = "---\nname: invoice\ndescription: File an invoice\n---\nSteps"
    res = client(api).skills.save(skill_md=md, note="learned again")
    assert res["version"] == 2
    assert api.routes() == [("POST", "/api/v1/skills"), ("POST", "/api/v1/skills/invoice/versions")]
    assert api.calls[0][3] == {"skillMd": md, "note": "learned again", "teamId": "team-1"}
    assert api.calls[1][2] == {"teamId": "team-1"} and api.calls[1][3] == {"skillMd": md, "note": "learned again"}

    other = Api(lambda *a: (400, {"error": "invalid", "message": "bad"}))
    with pytest.raises(CapsulateError):
        client(other).skills.save(name="x")
    assert len(other.calls) == 1


def test_the_async_client_waits_the_same_way():
    answers = iter([(200, {"runId": "r-1", "status": "succeeded", "done": 1, "steps": [{"i": 0}]})])

    async def go():
        async with aclient(Api(lambda *a: next(answers))) as cap:
            return await cap.runs.wait("r-1")

    assert asyncio.run(go())["status"] == "succeeded"


# ---- webhooks ----

# The public Standard Webhooks test vector (not a secret).
VECTOR_SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"  # gitleaks:allow
VECTOR_HEADERS = {
    "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
    "webhook-timestamp": "1614265330",
    "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
}
VECTOR_BODY = '{"test": 2432232314}'


def test_verify_webhook_accepts_the_standard_vector():
    assert verify_webhook(VECTOR_SECRET, VECTOR_HEADERS, VECTOR_BODY, now=1614265330) == {"test": 2432232314}
    assert verify_webhook(VECTOR_SECRET, {k.title(): v for k, v in VECTOR_HEADERS.items()}, VECTOR_BODY.encode(), now=1614265400)
    rotated = {**VECTOR_HEADERS, "webhook-signature": "v1,b2xk " + VECTOR_HEADERS["webhook-signature"]}
    assert verify_webhook(VECTOR_SECRET, rotated, VECTOR_BODY, now=1614265330)


def test_verify_webhook_refuses_a_forgery_a_replay_and_a_changed_body():
    other = "whsec_" + base64.b64encode(b"another secret of thirty two by").decode()
    with pytest.raises(WebhookVerificationError, match="no signature matches"):
        verify_webhook(other, VECTOR_HEADERS, VECTOR_BODY, now=1614265330)
    with pytest.raises(WebhookVerificationError, match="tolerance"):
        verify_webhook(VECTOR_SECRET, VECTOR_HEADERS, VECTOR_BODY, now=1614265330 + 301)
    with pytest.raises(WebhookVerificationError, match="no signature matches"):
        verify_webhook(VECTOR_SECRET, VECTOR_HEADERS, '{"test":2432232314}', now=1614265330)
    with pytest.raises(WebhookVerificationError, match="missing"):
        verify_webhook(VECTOR_SECRET, {}, VECTOR_BODY)
    with pytest.raises(WebhookVerificationError, match="not a webhook secret"):
        verify_webhook("whsec_not base64!", VECTOR_HEADERS, VECTOR_BODY, now=1614265330)


def test_verify_webhook_refuses_an_empty_or_missing_secret():
    # An empty key is a key anyone can sign with: a secret that did not reach the process (an unset variable read
    # with a "" default) must refuse every delivery, never accept one signed with b"".
    body = '{"type":"capsule.ask","data":{}}'
    sig = base64.b64encode(hmac.new(b"", b"msg_1.1797496000." + body.encode(), hashlib.sha256).digest()).decode()
    headers = {"webhook-id": "msg_1", "webhook-timestamp": "1797496000", "webhook-signature": f"v1,{sig}"}
    for secret in ("", "whsec_", None):
        with pytest.raises(WebhookVerificationError, match="no webhook secret"):
            verify_webhook(secret, headers, body, now=1797496000)  # type: ignore[arg-type]


def test_verify_webhook_checks_what_it_signs():
    key = b"k" * 32
    body = b'{"type":"run.finished","timestamp":"2026-12-17T10:00:00Z","data":{"runId":"r-1"}}'
    sig = base64.b64encode(hmac.new(key, b"msg_1.1797496000." + body, hashlib.sha256).digest()).decode()
    headers = {"webhook-id": "msg_1", "webhook-timestamp": "1797496000", "webhook-signature": f"v1,{sig}"}
    event = verify_webhook("whsec_" + base64.b64encode(key).decode(), headers, body, now=1797496010)
    assert event["type"] == "run.finished" and event["data"]["runId"] == "r-1"


def test_runs_task_names_the_key_and_launches_with_the_team_and_reply_answers_the_model():
    api = Api(lambda m, p, b, r: (202, {"runId": "r-t", "status": "running", "task": "Sum the invoices"}))
    cap = client(api)
    run = cap.runs.task(
        "Sum the invoices",
        model={"provider": "anthropic", "key": "ANTHROPIC_KEY", "agent": "claude-code"},
        capsule={"templateId": "ubuntu-22.04-desktop"},
        limits={"maxMinutes": 20},
    )
    assert run["task"] == "Sum the invoices"
    method, path, _, body, _ = api.calls[0]
    assert (method, path) == ("POST", "/api/v1/runs")
    assert body == {
        "task": "Sum the invoices",
        "model": {"provider": "anthropic", "key": "ANTHROPIC_KEY", "agent": "claude-code"},
        "capsule": {"templateId": "ubuntu-22.04-desktop"},
        "limits": {"maxMinutes": 20},
        "teamId": "team-1",
    }
    cap.runs.models()
    assert api.calls[1][:3] == ("GET", "/api/v1/runs/models", {"teamId": "team-1"})
    cap.runs.reply("r-t", "Only December's")
    assert api.calls[2][1] == "/api/v1/runs/r-t/continue" and api.calls[2][3] == {"values": {"answer": "Only December's"}}


def test_runs_task_puts_a_new_capsules_variables_in_its_launch_body():
    api = Api(lambda m, p, b, r: (202, {"runId": "r-v", "status": "running"}))
    cap = client(api)
    cap.runs.task(
        "Log in and export",
        model={"provider": "capsulate"},
        capsule={"templateId": "ubuntu-22.04-desktop", "env": {"REGION": "eu"}},
        env={"SITE_USER": "ana"},
    )
    assert len(api.calls) == 1
    body = api.calls[0][3]
    assert body["capsule"] == {"templateId": "ubuntu-22.04-desktop", "env": {"REGION": "eu", "SITE_USER": "ana"}}
    assert "env" not in body and body["task"] == "Log in and export"


def test_runs_task_on_a_running_capsule_sets_secrets_and_copies_files_before_it_starts():
    def answer(m, p, b, r):
        return (202, {"runId": "r-f", "status": "running"}) if p == "/api/v1/runs" else (200, {})

    api = Api(answer)
    cap = client(api)
    cap.runs.task(
        "Sum the invoices",
        model={"provider": "anthropic", "key": "ANTHROPIC_KEY"},
        session_id="ses-1",
        env={"SHEET_PASSWORD": "x"},
        files=[{"name": "invoices.csv", "content": "a,b\n1,2\n"}, {"name": "logo.png", "content": b"\x89PNG"}],
    )
    assert [(c[0], c[1]) for c in api.calls] == [
        ("POST", "/api/v1/sessions/ses-1/env"),
        ("POST", "/api/v1/sessions/ses-1/files"),
        ("POST", "/api/v1/sessions/ses-1/files"),
        ("POST", "/api/v1/runs"),
    ]
    assert api.calls[0][3] == {"sessionId": "ses-1", "vars": {"SHEET_PASSWORD": "x"}, "secret": True}
    assert api.calls[1][3]["path"] == "/home/capsulate/Desktop/invoices.csv"
    assert base64.b64decode(api.calls[1][3]["contentB64"]) == b"a,b\n1,2\n"
    assert base64.b64decode(api.calls[2][3]["contentB64"]) == b"\x89PNG"
    start = api.calls[3][3]
    assert start["task"] == (
        "Sum the invoices\n\nThe files for this task are on the desktop, in /home/capsulate/Desktop: invoices.csv, logo.png."
    )
    assert start["sessionId"] == "ses-1" and "env" not in start and "files" not in start


def test_runs_task_refuses_files_without_a_running_capsule_and_bad_names_before_any_call():
    api = Api(lambda m, p, b, r: (200, {}))
    cap = client(api)
    m = {"provider": "capsulate"}
    with pytest.raises(ValueError, match="launch it first"):
        cap.runs.task("x", model=m, capsule={"templateId": "ubuntu-22.04-desktop"}, files=[{"name": "a.txt", "content": "a"}])
    for bad in ("../a.txt", ".bashrc", "", "a/b"):
        with pytest.raises(ValueError, match="plain name"):
            cap.runs.task("x", model=m, session_id="ses-1", files=[{"name": bad, "content": "a"}])
    with pytest.raises(ValueError, match="given twice"):
        cap.runs.task("x", model=m, session_id="ses-1", files=[{"name": "a", "content": "1"}, {"name": "a", "content": "2"}])
    with pytest.raises(ValueError, match="at most 5"):
        cap.runs.task("x", model=m, session_id="ses-1", files=[{"name": f"f{i}", "content": ""} for i in range(6)])
    with pytest.raises(ValueError, match="over 10 MiB"):
        cap.runs.task("x", model=m, session_id="ses-1", files=[{"name": "big", "content": b"0" * (10 * 1024 * 1024 + 1)}])
    with pytest.raises(ValueError, match="variable name"):
        cap.runs.task("x", model=m, session_id="ses-1", env={"1BAD": "v"})
    assert api.calls == []
