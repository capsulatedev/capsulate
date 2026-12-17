// FEAT-76: capsulate_pen posts the stroke as given and answers a capsule without a pen as a result the model reads,
// not a thrown error. Over a fake fetch: no request leaves the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "@capsulate/sdk";
import { capsulateToolSpecs } from "./index.js";

function penTool(status: number, body: unknown) {
  const calls: Array<{ path: string; body: unknown }> = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    calls.push({ path: new URL(String(input)).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const tool = capsulateToolSpecs(cap).find((s) => s.name === "capsulate_pen");
  assert.ok(tool, "the pen tool exists");
  return { tool, calls };
}

test("a pen stroke is posted with its profile", async () => {
  const { tool, calls } = penTool(200, { ok: true, samples: 120, durationMs: 600, reduced: ["tilt"] });
  const out = await tool.execute({ sessionId: "sess-1", path: [[10, 20.5], [300, 40]], pressure: [0.1, 0.9], tiltX: 70, tool: "eraser" });
  assert.deepEqual(out, { ok: true, samples: 120, durationMs: 600, reduced: ["tilt"] });
  assert.equal(calls[0]?.path, "/api/v1/sessions/sess-1/pen");
  assert.deepEqual(calls[0]?.body, { sessionId: "sess-1", tool: "eraser", pressure: [0.1, 0.9], tiltX: 70, path: [[10, 20.5], [300, 40]] });
});

test("a capsule without a pen answers pen_unavailable", async () => {
  const { tool } = penTool(409, { error: "pen_unavailable", message: "This capsule takes no pen: Windows takes no pen yet" });
  const out = (await tool.execute({ sessionId: "sess-1", path: [[1, 1]] })) as { ok: boolean; error?: string; message?: string };
  assert.equal(out.ok, false);
  assert.equal(out.error, "pen_unavailable");
  assert.match(out.message ?? "", /takes no pen/);
});
