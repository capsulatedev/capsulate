// FEAT-44 — the phone of an Android capsule over a fake fetch: every call is a computer-use route with surface
// "android", in the phone's terms (tap, long press, swipe, back).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "./index.js";

type Call = { path: string; body: any };

function fakeApi(answer: (path: string) => unknown) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace(/^\/api\/v1/, "");
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(answer(path)), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { cap: new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" }), calls };
}

test("every phone call carries surface android to its route", async () => {
  const { cap, calls } = fakeApi((path) =>
    path.endsWith("/wait_element")
      ? { backend: "android", found: true, element: { role: "button", name: "Settings", x: 540, y: 414, w: 180, h: 240, cx: 630, cy: 534 } }
      : { ok: true },
  );
  const phone = cap.capsules.phone("s1");
  await phone.tap(274, 892);
  await phone.longPress(274, 892);
  await phone.swipe(360, 900, 360, 300);
  await phone.swipe(274, 892, 274, 700, { hold: true });
  await phone.type("سلام");
  await phone.back();
  await phone.uiTree({ interesting: true });
  await phone.findElement({ name: "Gallery" });
  await phone.elementAction("set_value", { role: "text" }, { value: "hi", window: "ignored" });
  await phone.screenInfo();
  await phone.screenshot({ format: "jpeg" });
  const el = await phone.tapElement({ name: "Settings" });
  assert.equal(el.cx, 630);
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/sessions/s1/click", "/sessions/s1/click", "/sessions/s1/drag", "/sessions/s1/drag", "/sessions/s1/type",
      "/sessions/s1/key", "/sessions/s1/ui_tree", "/sessions/s1/find_element", "/sessions/s1/element/set_value",
      "/sessions/s1/screen", "/sessions/s1/screenshot", "/sessions/s1/wait_element", "/sessions/s1/click"],
  );
  for (const c of calls) assert.equal(c.body.surface, "android", c.path);
  assert.deepEqual(calls[0]!.body, { sessionId: "s1", surface: "android", x: 274, y: 892, button: "left", count: 1 });
  assert.equal(calls[1]!.body.button, "right");
  assert.equal(calls[3]!.body.button, "right");
  assert.deepEqual(calls[5]!.body.keys, ["back"]);
  assert.equal(calls[8]!.body.window, undefined);
  assert.deepEqual(calls[12]!.body, { sessionId: "s1", surface: "android", x: 630, y: 534, button: "left", count: 1 });
});

// BUG-72 and BUG-73: the API answers a phone that is still waking up with 503 phone_not_ready and a Retry-After,
// having done nothing; the SDK waits and tries again. A refusal (409 no_phone) or another failure comes back at once.
function scriptedApi(answers: Array<{ status: number; body: unknown; retryAfter?: string }>) {
  const paths: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    paths.push(new URL(String(input)).pathname.replace(/^\/api\/v1/, ""));
    const a = answers.shift() ?? { status: 200, body: { ok: true } };
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (a.retryAfter !== undefined) headers["retry-after"] = a.retryAfter;
    return new Response(JSON.stringify(a.body), { status: a.status, headers });
  }) as typeof fetch;
  return { cap: new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" }), paths };
}

const waking = { status: 503, body: { error: "phone_not_ready", message: "Click failed: the phone is not available" }, retryAfter: "0" };

test("a phone call waits for a phone that is still waking up", async () => {
  const { cap, paths } = scriptedApi([waking, waking, { status: 200, body: { ok: true } }]);
  const res = await cap.capsules.phone("s1").tap(10, 20);
  assert.equal(res.ok, true);
  assert.deepEqual(paths, ["/sessions/s1/click", "/sessions/s1/click", "/sessions/s1/click"]);
});

test("a phone call gives up with the 503 once readyWaitMs has passed", async () => {
  const { cap, paths } = scriptedApi([{ ...waking, retryAfter: "5" }]);
  const phone = cap.capsules.phone("s1");
  phone.readyWaitMs = 1_000;
  await assert.rejects(phone.screenInfo(), (e: any) => e.status === 503 && e.retryAfterSec === 5 && e.code === "phone_not_ready");
  assert.equal(paths.length, 1);
});

test("a capsule without a phone and other failures are not retried", async () => {
  const noPhone = { status: 409, body: { error: "no_phone", message: "This capsule has no phone" } };
  const failed = { status: 502, body: "Click failed: RuntimeError: phone: uiautomator crashed" };
  const unsignalled = { status: 503, body: { error: "no_capacity" } };
  for (const answer of [noPhone, failed, unsignalled]) {
    const { cap, paths } = scriptedApi([answer, { status: 200, body: { ok: true } }]);
    await assert.rejects(cap.capsules.phone("s1").tap(1, 1), (e: any) => e.status === answer.status);
    assert.equal(paths.length, 1, JSON.stringify(answer));
  }
});

// FEAT-59: the phone's screen size, by preset or by a size of your own, on its own route with surface android.
test("setScreen sends a preset or a size to screen/size", async () => {
  const { cap, calls } = fakeApi(() => ({ width: 1600, height: 2560, dpi: 320, preset: "tablet", changed: true, tookMs: 6600 }));
  const phone = cap.capsules.phone("s1");
  const r = await phone.setScreen("tablet");
  assert.equal(r.preset, "tablet");
  assert.equal(r.changed, true);
  await phone.setScreen({ width: 1080, height: 1920, dpi: 400 });
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/sessions/s1/screen/size", "/sessions/s1/screen/size"],
  );
  assert.deepEqual(calls[0]!.body, { sessionId: "s1", surface: "android", preset: "tablet" });
  assert.deepEqual(calls[1]!.body, { sessionId: "s1", surface: "android", width: 1080, height: 1920, dpi: 400 });
});

// FEAT-77: the phone's stylus is the desktop pen's route with surface android, the stroke's options passed as they are
// and a screenshot asked for in the API's fields.
test("phone.pen draws on the phone through the pen route", async () => {
  const { cap, calls } = fakeApi(() => ({ ok: true, samples: 12, durationMs: 60 }));
  const r = await cap.capsules.phone("s1").pen({
    path: [[100, 300], [600, 900]],
    pressure: [0.2, 0.9],
    tiltX: 30,
    tool: "eraser",
    screenshot: true,
  });
  assert.equal(r.samples, 12);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.path, "/sessions/s1/pen");
  assert.deepEqual(calls[0]!.body, {
    sessionId: "s1",
    surface: "android",
    path: [[100, 300], [600, 900]],
    pressure: [0.2, 0.9],
    tiltX: 30,
    tool: "eraser",
    screenshot: true,
  });
});

// FEAT-90: the phone's touch screen is the desktop touch's route with surface android.
test("phone.touch pinches on the phone through the touch route", async () => {
  const { cap, calls } = fakeApi(() => ({ ok: true, contacts: 2, samples: 40, durationMs: 300 }));
  const r = await cap.capsules.phone("s1").touch({ gesture: "pinch", x: 360, y: 640, scale: 2, screenshot: true });
  assert.equal(r.contacts, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.path, "/sessions/s1/touch");
  assert.deepEqual(calls[0]!.body, {
    sessionId: "s1",
    surface: "android",
    gesture: "pinch",
    x: 360,
    y: 640,
    scale: 2,
    screenshot: true,
  });
});
