// FEAT-90: capsulate_touch posts the gesture as given, capsulate_press_keys posts a hold, and a capsule without a
// touch screen is a result the model reads, not a thrown error. Over a fake fetch: no request leaves the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "@capsulate/sdk";
import { capsulateToolSpecs } from "./index.js";

function tools(status: number, body: unknown) {
  const calls: Array<{ path: string; body: unknown }> = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    calls.push({ path: new URL(String(input)).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const specs = capsulateToolSpecs(cap);
  const touch = specs.find((s) => s.name === "capsulate_touch");
  const keys = specs.find((s) => s.name === "capsulate_press_keys");
  assert.ok(touch && keys, "the touch and key tools exist");
  return { touch, keys, calls };
}

test("a pinch is posted as given, and a key hold carries holdMs", async () => {
  const { touch, keys, calls } = tools(200, { ok: true, contacts: 2, samples: 62, durationMs: 250 });
  const out = await touch.execute({ sessionId: "sess-1", gesture: "pinch", x: 640, y: 400, scale: 2 });
  assert.deepEqual(out, { ok: true, contacts: 2, samples: 62, durationMs: 250 });
  assert.equal(calls[0]?.path, "/api/v1/sessions/sess-1/touch");
  assert.deepEqual(calls[0]?.body, { sessionId: "sess-1", gesture: "pinch", x: 640, y: 400, scale: 2 });
  await keys.execute({ sessionId: "sess-1", keys: ["w"], holdMs: 300 });
  assert.deepEqual(calls[1]?.body, { sessionId: "sess-1", keys: ["w"], holdMs: 300 });
});

test("a capsule without a touch screen answers touch_unavailable", async () => {
  const { touch } = tools(409, { error: "touch_unavailable", message: "This capsule takes no touch: Windows takes no touch yet" });
  const out = (await touch.execute({ sessionId: "sess-1", contacts: [{ path: [[1, 1]] }] })) as { ok: boolean; error?: string; message?: string };
  assert.equal(out.ok, false);
  assert.equal(out.error, "touch_unavailable");
  assert.match(out.message ?? "", /takes no touch/);
});

test("phone true touches the phone: the touch route with surface android", async () => {
  const { touch, calls } = tools(200, { ok: true, contacts: 2, samples: 40, durationMs: 300 });
  await touch.execute({ sessionId: "sess-1", gesture: "pinch", x: 360, y: 640, scale: 0.5, phone: true });
  assert.equal(calls[0]?.path, "/api/v1/sessions/sess-1/touch");
  assert.deepEqual(calls[0]?.body, { sessionId: "sess-1", surface: "android", gesture: "pinch", x: 360, y: 640, scale: 0.5 });
});
