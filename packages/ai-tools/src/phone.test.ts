// capsulate_phone (FEAT-44): every action reaches the phone with surface "android", a missing field is an answer the
// model can act on, and a 422 from the phone comes back as not done. Over a fake fetch: no request leaves the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "@capsulate/sdk";
import { capsulateToolSpecs, CAPSULATE_GUIDANCE, type ToolSpec } from "./index.js";
import { PHONE_ACTIONS, phoneMissing } from "./phone.js";

type Body = Record<string, unknown>;
type Call = { route: string; body: Body };

function phoneTool(answer: (route: string) => { status?: number; body: Body } = () => ({ body: { ok: true } })): {
  tool: ToolSpec;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const route = u.pathname.replace(/^\/api\/v1\/sessions\/[^/]+\//, "");
    calls.push({ route, body: JSON.parse(String(init?.body ?? "{}")) as Body });
    const a = answer(route);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const tool = capsulateToolSpecs(cap).find((s) => s.name === "capsulate_phone");
  assert.ok(tool, "the phone tool exists");
  return { tool, calls };
}

test("every action goes to the phone with surface android", async () => {
  const { tool, calls } = phoneTool((route) =>
    route === "wait_element"
      ? { body: { backend: "android", found: true, element: { cx: 10, cy: 20, name: "Settings" } } }
      : route === "screenshot"
        ? { body: { imageB64: "iVBORw0KGgo=", format: "png", width: 720, height: 1280 } }
        : { body: { ok: true } },
  );
  const sel = { name: "Settings" };
  const cases: Array<[Body, string[]]> = [
    [{ action: "screenshot" }, ["screenshot"]],
    [{ action: "tap", x: 1, y: 2 }, ["click"]],
    [{ action: "long_press", x: 1, y: 2 }, ["click"]],
    [{ action: "swipe", x: 1, y: 2, x2: 3, y2: 4, hold: true }, ["drag"]],
    [{ action: "scroll", x: 1, y: 2, dy: 1 }, ["scroll"]],
    [{ action: "type", text: "سلام" }, ["type"]],
    [{ action: "key", keys: ["ctrl+a"] }, ["key"]],
    [{ action: "back" }, ["key"]],
    [{ action: "home" }, ["key"]],
    [{ action: "recents" }, ["key"]],
    [{ action: "ui_tree" }, ["ui_tree"]],
    [{ action: "find", selector: sel }, ["find_element"]],
    [{ action: "wait", selector: sel }, ["wait_element"]],
    [{ action: "tap_element", selector: sel }, ["wait_element", "click"]],
    [{ action: "element", selector: sel, elementAction: "set_value", value: "x" }, ["element/set_value"]],
    [{ action: "info" }, ["screen"]],
    [{ action: "screen_size", preset: "tablet" }, ["screen/size"]],
  ];
  assert.deepEqual(cases.map(([a]) => a.action).sort(), [...PHONE_ACTIONS].sort(), "every action is covered");
  for (const [args, routes] of cases) {
    calls.length = 0;
    const out = (await tool.execute({ sessionId: "sess-1", ...args })) as Body;
    assert.notEqual(out?.ok, false, `${String(args.action)}: ${JSON.stringify(out)}`);
    assert.deepEqual(calls.map((c) => c.route), routes, String(args.action));
    assert.ok(calls.every((c) => c.body.surface === "android"), `${String(args.action)} carries surface android`);
  }
});

test("the phone's buttons and holds map as the phone expects", async () => {
  const { tool, calls } = phoneTool();
  await tool.execute({ sessionId: "s", action: "home" });
  assert.deepEqual(calls.at(-1)?.body.keys, ["home"]);
  await tool.execute({ sessionId: "s", action: "long_press", x: 5, y: 6 });
  assert.equal(calls.at(-1)?.body.button, "right");
  await tool.execute({ sessionId: "s", action: "swipe", path: [[1, 2], [3, 4]] });
  assert.deepEqual(calls.at(-1)?.body.path, [[1, 2], [3, 4]]);
  assert.equal(calls.at(-1)?.body.button, "left");
});

test("a missing field is an answer, and nothing is sent", async () => {
  const { tool, calls } = phoneTool();
  assert.deepEqual(phoneMissing({ sessionId: "s", action: "swipe", x: 1, y: 2 }), ["x2", "y2"]);
  assert.deepEqual(phoneMissing({ sessionId: "s", action: "key", keys: [] }), ["keys"]);
  const out = (await tool.execute({ sessionId: "s", action: "tap", x: 1 })) as Body;
  assert.equal(out.ok, false);
  assert.match(String(out.message), /needs y/);
  assert.equal(calls.length, 0);
});

test("an element the phone does not have comes back as not done", async () => {
  const { tool } = phoneTool(() => ({ status: 422, body: { error: "not_found", message: "no element matches" } }));
  const out = (await tool.execute({ sessionId: "s", action: "element", selector: { name: "Nope" }, elementAction: "invoke" })) as Body;
  assert.equal(out.ok, false);
  assert.equal(out.error, "not_found");
});

test("the guidance tells the agent about the phone", () => {
  assert.match(CAPSULATE_GUIDANCE, /capsulate_phone/);
});

test("screen_size sends a preset or a size, and needs one of them", async () => {
  const { tool, calls } = phoneTool(() => ({ body: { width: 1080, height: 1920, dpi: 400, changed: true, tookMs: 6600 } }));
  await tool.execute({ sessionId: "s", action: "screen_size", preset: "tablet-landscape" });
  assert.equal(calls.at(-1)?.body.preset, "tablet-landscape");
  await tool.execute({ sessionId: "s", action: "screen_size", width: 1080, height: 1920, dpi: 400 });
  assert.deepEqual(calls.at(-1)?.body, { sessionId: "s", surface: "android", width: 1080, height: 1920, dpi: 400 });
  calls.length = 0;
  const out = (await tool.execute({ sessionId: "s", action: "screen_size", width: 1080 })) as Body;
  assert.equal(out.ok, false);
  assert.match(String(out.message), /preset \(or width and height\)/);
  assert.equal(calls.length, 0, "nothing is sent");
});
