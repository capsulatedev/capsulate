// CapsulateComputerToolset on the real Anthropic SDK helper, offline: the tools entry it declares, the tool_result
// blocks it answers with, and one tool runner turn against a fake Messages API. No request leaves the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { CapsulateComputerToolset } from "./toolset.js";
import { fakeCapsule } from "./fake.test.helper.js";

const allow = () => true;
let n = 0;
const use = (name: string, input: Record<string, unknown> = {}) =>
  ({ type: "tool_use", id: `toolu_${++n}`, name, toolset_name: "computer", input }) as any;
const texts = (r: any) => (Array.isArray(r.content) ? r.content : [{ type: "text", text: r.content }]).filter((b: any) => b.type === "text").map((b: any) => b.text).join(" ");

test("the tools entry is the 2026-08-01 toolset, with the four members a capsule cannot do yet turned off", async () => {
  const { capsule } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const t = new CapsulateComputerToolset(capsule, { confirm: allow, toolConfigs: { cache_control: { type: "ephemeral" } } });
  const entry = t.toJSON() as any;
  assert.equal(entry.type, "computer_toolset_20260801");
  assert.deepEqual(entry.cache_control, { type: "ephemeral" });
  assert.equal(entry.name, undefined, "the toolset entry takes no name");
  const off = Object.entries(entry.configs ?? {}).filter(([, v]: any) => v.enabled === false).map(([k]) => k).sort();
  assert.deepEqual(off, ["hold_key", "left_mouse_down", "left_mouse_up", "triple_click"]);
});

test("the SDK insists on a confirm callable, because the driver types and presses keys", async () => {
  const { capsule } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  assert.throws(() => new CapsulateComputerToolset(capsule));
  // Turning the keyboard members off is the other way the SDK accepts.
  new CapsulateComputerToolset(capsule, { configs: { type: { enabled: false }, key: { enabled: false } } });
});

test("members answer with the SDK's results: an image, a confirmation, the cursor", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 12, y: 34 } });
  const t = new CapsulateComputerToolset(capsule, { confirm: allow });

  const shot: any = await t.toolResult(use("screenshot"));
  assert.equal(shot.toolset_name, "computer");
  assert.equal(shot.is_error, undefined);
  const img = shot.content.find((b: any) => b.type === "image");
  assert.deepEqual(img.source, { type: "base64", media_type: "image/png", data: "SU1BR0U=" });

  const click: any = await t.toolResult(use("left_click", { coordinate: [640, 400] }));
  assert.match(texts(click), /Clicked/);
  assert.deepEqual(calls.at(-1), { method: "POST", path: "/sessions/c1/click", body: { sessionId: "c1", x: 640, y: 400, button: "left", count: 1 } });

  const pos: any = await t.toolResult(use("cursor_position"));
  assert.match(texts(pos), /X=12,Y=34/);

  await t.toolResult(use("type", { text: "hello" }));
  await t.toolResult(use("key", { text: "ctrl+s", repeat: 2 }));
  await t.toolResult(use("scroll", { coordinate: [10, 10], scroll_direction: "down", scroll_amount: 5 }));
  await t.toolResult(use("left_click_drag", { start_coordinate: [1, 2], coordinate: [3, 4] }));
  await t.toolResult(use("double_click", { coordinate: [5, 6] }));
  await t.toolResult(use("mouse_move", { coordinate: [7, 8] }));
  const zoom: any = await t.toolResult(use("zoom", { region: [0, 0, 100, 50] }));
  assert.ok(zoom.content.some((b: any) => b.type === "image"));
  assert.deepEqual(
    calls.slice(-7).map((c) => c.path.replace("/sessions/c1/", "")),
    ["type", "key", "scroll", "drag", "click", "move", "screenshot"],
  );
  assert.deepEqual(calls.at(-6)!.body.keys, ["ctrl+s", "ctrl+s"]);
  assert.deepEqual(calls.at(-1)!.body, { sessionId: "c1", x: 0, y: 0, w: 100, h: 50 });
});

test("a refusal reaches the model as an error result it can read, and nothing runs on the capsule", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const t = new CapsulateComputerToolset(capsule, { confirm: (ctx) => ctx.member !== "type" });
  const before = calls.length;

  const shift: any = await t.toolResult(use("left_click", { coordinate: [5, 5], text: "shift" }));
  assert.equal(shift.is_error, true);
  assert.equal(shift.toolset_name, "computer");
  assert.match(texts(shift), /Holding shift during left_click is not supported/);

  const outside: any = await t.toolResult(use("left_click", { coordinate: [5000, 5] }));
  assert.equal(outside.is_error, true);
  assert.match(texts(outside), /outside the 1280x800 screenshot/);

  const declined: any = await t.toolResult(use("type", { text: "rm -rf /" }));
  assert.equal(declined.is_error, true);
  assert.ok(!calls.slice(before).some((c) => c.path.endsWith("/type")), "a declined type never reaches the capsule");

  const triple: any = await t.toolResult(use("triple_click", { coordinate: [5, 5] }));
  assert.equal(triple.is_error, true, "a disabled member is refused by the SDK");
  assert.ok(!calls.slice(before).some((c) => c.path.endsWith("/click")));
});

test("a capsule failure is answered in our words, without the raw error", async () => {
  const { capsule } = await fakeCapsule({
    width: 1280,
    height: 800,
    cursor: { x: 0, y: 0 },
    override: (path) => (path === "/sessions/c1/key" ? { status: 502, body: { message: "node unreachable" } } : undefined),
  });
  const t = new CapsulateComputerToolset(capsule, { confirm: allow });
  const r: any = await t.toolResult(use("key", { text: "Return" }));
  assert.equal(r.is_error, true);
  assert.match(texts(r), /The capsule could not do it \(502\)/);
});

test("one tool runner turn against a fake Messages API: Claude's batch runs in order and every result echoes the toolset", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const t = new CapsulateComputerToolset(capsule, { confirm: allow });
  const requests: any[] = [];
  const replies = [
    {
      content: [
        { type: "text", text: "Looking first." },
        { type: "tool_use", id: "toolu_a", name: "screenshot", toolset_name: "computer", input: {} },
        { type: "tool_use", id: "toolu_b", name: "left_click", toolset_name: "computer", input: { coordinate: [20, 30] } },
        { type: "tool_use", id: "toolu_c", name: "key", toolset_name: "computer", input: { text: "Return" } },
      ],
      stop_reason: "tool_use",
    },
    { content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" },
  ];
  const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)));
    const r = replies.shift()!;
    const body = { id: `msg_${requests.length}`, type: "message", role: "assistant", model: "claude-opus-5-5", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, ...r };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const client = new Anthropic({ apiKey: "sk-ant-test", baseURL: "https://anthropic.example.test", fetch: fetchImpl, maxRetries: 0 });

  const final = await client.beta.messages.toolRunner({
    model: "claude-opus-5-5",
    max_tokens: 1024,
    tools: [t],
    messages: [{ role: "user", content: "Press Return in the editor." }],
  });

  assert.equal((final.content[0] as any).text, "Done.");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].tools[0].type, "computer_toolset_20260801");
  const results = requests[1].messages.at(-1).content;
  assert.deepEqual(results.map((r: any) => [r.tool_use_id, r.toolset_name, r.is_error ?? false]), [
    ["toolu_a", "computer", false],
    ["toolu_b", "computer", false],
    ["toolu_c", "computer", false],
  ]);
  assert.ok(results[0].content.some((b: any) => b.type === "image"));
  assert.deepEqual(
    calls.filter((c) => !c.path.endsWith("/screen")).map((c) => c.path.replace("/sessions/c1/", "")),
    ["screenshot", "click", "key"],
  );
});
