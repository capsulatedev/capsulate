// BUG-93: capsulate_click_element does not click an element another window hides. The daemon lists such an element
// last and marks it "occluded"; when it is still the best match, the tool says so instead of clicking its point (which
// belongs to the window on top) and reporting success. Over a fake fetch: no request leaves the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "@capsulate/sdk";
import { capsulateToolSpecs } from "./index.js";

function clickTool(states: string[]) {
  const paths: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const u = new URL(String(input));
    paths.push(u.pathname);
    const body = u.pathname.endsWith("/find_element")
      ? { backend: "atspi", count: 1, matches: [{ role: "button", name: "Save", x: 80, y: 55, w: 24, h: 16, cx: 92, cy: 63, states }] }
      : { ok: true };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const tool = capsulateToolSpecs(cap).find((s) => s.name === "capsulate_click_element");
  assert.ok(tool, "the click tool exists");
  return { tool, paths };
}

test("an element behind another window is not clicked", async () => {
  const { tool, paths } = clickTool(["enabled", "occluded"]);
  const out = (await tool.execute({ sessionId: "sess-1", role: "button", name: "Save" })) as { ok: boolean; error?: string };
  assert.equal(out.ok, false);
  assert.match(out.error ?? "", /behind another window/);
  assert.ok(!paths.some((p) => p.endsWith("/click")), "no click was sent");
});

test("a visible element is clicked at its center", async () => {
  const { tool, paths } = clickTool(["enabled"]);
  const out = await tool.execute({ sessionId: "sess-1", role: "button", name: "Save" });
  assert.deepEqual(out, { ok: true, clicked: { role: "button", name: "Save", cx: 92, cy: 63 } });
  assert.ok(paths.some((p) => p.endsWith("/click")), "the click was sent");
});
