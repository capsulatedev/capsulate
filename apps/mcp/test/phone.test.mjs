// capsulate_phone (FEAT-44): every action reaches the SDK's Phone, which sends surface "android", and a missing
// field is a tool error that names it. Run after `npm run build`; no network: the SDK posts to a recorder.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "@capsulate/sdk";
import { run, missing, PHONE_ACTIONS } from "../dist/tools-phone.js";

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });

/** A Capsulate whose HTTP layer records each request and answers from `answer`. */
function recorder(answer = () => ({ ok: true })) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    const path = new URL(url).pathname;
    calls.push({ path, body });
    return new Response(JSON.stringify(answer(path, body)), { status: 200, headers: { "content-type": "application/json" } });
  };
  const cap = new Capsulate({ apiKey: "cap_test", baseUrl: "https://api.example.test", fetch });
  return { cap, calls };
}

test("every action routes to the phone with surface android", async () => {
  const { cap, calls } = recorder((path) => {
    if (path.endsWith("/wait_element")) return { backend: "android", found: true, element: { cx: 10, cy: 20, name: "Settings" } };
    if (path.endsWith("/screenshot")) return { imageB64: "iVBORw0KGgo=", format: "png", width: 720, height: 1280 };
    if (path.endsWith("/screen/size")) return { width: 1600, height: 2560, dpi: 320, preset: "tablet", changed: true, tookMs: 6600 };
    return { ok: true };
  });
  const sel = { name: "Settings" };
  const cases = [
    [{ action: "screenshot" }, "screenshot"],
    [{ action: "tap", x: 1, y: 2 }, "click"],
    [{ action: "long_press", x: 1, y: 2 }, "click"],
    [{ action: "swipe", x: 1, y: 2, x2: 3, y2: 4 }, "drag"],
    [{ action: "swipe", path: [[1, 2], [3, 4], [5, 6]] }, "drag"],
    [{ action: "scroll", x: 1, y: 2, dy: 1 }, "scroll"],
    [{ action: "type", text: "سلام" }, "type"],
    [{ action: "key", keys: ["ctrl+a"] }, "key"],
    [{ action: "back" }, "key"],
    [{ action: "home" }, "key"],
    [{ action: "recents" }, "key"],
    [{ action: "ui_tree" }, "ui_tree"],
    [{ action: "find", selector: sel }, "find_element"],
    [{ action: "wait", selector: sel, timeoutMs: 100 }, "wait_element"],
    [{ action: "element", selector: sel, elementAction: "set_value", value: "x" }, "element/set_value"],
    [{ action: "info" }, "screen"],
    [{ action: "screen_size", preset: "tablet" }, "screen/size"],
  ];
  for (const [args, route] of cases) {
    calls.length = 0;
    const r = await run(cap, { sessionId: "sess-1", ...args }, ok);
    assert.ok(!r.isError, `${args.action}: ${JSON.stringify(r)}`);
    assert.equal(calls.length, 1, `${args.action} made one request`);
    assert.ok(calls[0].path.endsWith(`/sessions/sess-1/${route}`), `${args.action} -> ${calls[0].path}`);
    assert.equal(calls[0].body.surface, "android", `${args.action} carries surface android`);
  }
  const covered = new Set([...cases.map(([a]) => a.action), "tap_element"]);
  assert.deepEqual([...PHONE_ACTIONS].sort(), [...covered].sort(), "every action is covered (tap_element below)");
});

test("buttons, holds and screenshots map as the phone expects", async () => {
  const { cap, calls } = recorder((path) =>
    path.endsWith("/screenshot") ? { imageB64: "iVBORw0KGgo=", format: "png", width: 720, height: 1280 } : { ok: true },
  );
  await run(cap, { sessionId: "s", action: "back" }, ok);
  assert.deepEqual(calls.at(-1).body.keys, ["back"]);
  await run(cap, { sessionId: "s", action: "long_press", x: 5, y: 6 }, ok);
  assert.equal(calls.at(-1).body.button, "right");
  await run(cap, { sessionId: "s", action: "swipe", x: 1, y: 2, x2: 3, y2: 4, hold: true }, ok);
  assert.equal(calls.at(-1).body.button, "right");
  const shot = await run(cap, { sessionId: "s", action: "screenshot" }, ok);
  assert.equal(shot.content[0].type, "image");
  assert.match(shot.content[1].text, /720x1280 of the phone/);
});

test("tap_element waits for the element and taps its center", async () => {
  const { cap, calls } = recorder((path) =>
    path.endsWith("/wait_element") ? { backend: "android", found: true, element: { cx: 10, cy: 20, name: "Settings" } } : { ok: true },
  );
  const r = await run(cap, { sessionId: "s", action: "tap_element", selector: { name: "Settings" } }, ok);
  assert.ok(!r.isError);
  assert.deepEqual(calls.map((c) => c.path.split("/").pop()), ["wait_element", "click"]);
  assert.equal(calls[1].body.x, 10);
  assert.equal(calls[1].body.y, 20);
  assert.ok(calls.every((c) => c.body.surface === "android"));
});

test("a missing field is a tool error that names it, and nothing is sent", async () => {
  const { cap, calls } = recorder();
  assert.deepEqual(missing({ sessionId: "s", action: "tap", x: 1 }), ["y"]);
  assert.deepEqual(missing({ sessionId: "s", action: "swipe", x: 1, y: 2 }), ["x2", "y2"]);
  assert.deepEqual(missing({ sessionId: "s", action: "swipe", path: [[1, 2], [3, 4]] }), []);
  assert.deepEqual(missing({ sessionId: "s", action: "key", keys: [] }), ["keys"]);
  assert.deepEqual(missing({ sessionId: "s", action: "element", selector: {} }), ["elementAction"]);
  const r = await run(cap, { sessionId: "s", action: "type" }, ok);
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /needs text/);
  assert.equal(calls.length, 0);
});

test("screen_size says the new size, or that nothing changed, and needs a preset or a size", async () => {
  let answer = { width: 2560, height: 1600, dpi: 320, preset: "tablet-landscape", changed: true, tookMs: 6600 };
  const { cap, calls } = recorder(() => answer);
  let r = await run(cap, { sessionId: "s", action: "screen_size", preset: "tablet-landscape" }, ok);
  assert.deepEqual(calls.at(-1).body, { sessionId: "s", surface: "android", preset: "tablet-landscape" });
  assert.match(r.content[0].text, /now 2560x1600 at 320 dpi \(tablet-landscape\), after 6.6 s/);
  answer = { width: 1080, height: 1920, dpi: 400, changed: false, tookMs: 40 };
  r = await run(cap, { sessionId: "s", action: "screen_size", width: 1080, height: 1920, dpi: 400 }, ok);
  assert.deepEqual(calls.at(-1).body, { sessionId: "s", surface: "android", width: 1080, height: 1920, dpi: 400 });
  assert.match(r.content[0].text, /already was 1080x1920 at 400 dpi/);
  calls.length = 0;
  r = await run(cap, { sessionId: "s", action: "screen_size", height: 1920 }, ok);
  assert.ok(r.isError);
  assert.match(r.content[0].text, /preset \(or width and height\)/);
  assert.equal(calls.length, 0);
});
