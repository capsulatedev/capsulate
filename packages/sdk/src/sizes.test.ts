// BUG-128: the API names a snapshot's and a template's size `bytes`; the SDK typed it `sizeBytes`, which the API never
// sent, so every checkpoint read as 0 B. The SDK now types `bytes` and keeps `sizeBytes` as a copy of it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "./index.js";

// Fields as the orchestrator's contracts.Snapshot and contracts.Template marshal them.
const snapshot = { id: "snap-128", sessionId: "sess-128", teamId: "team-1", golden: "ubuntu-22.04-desktop", bytes: 524288000, status: "ready" };
const template = { id: "tpl-128", teamId: "team-1", name: "retake-env", bytes: 1073741824, home: "local" };

function capAnswering(routes: Record<string, unknown>) {
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${new URL(String(url)).pathname}`;
    const body = routes[key];
    return new Response(JSON.stringify(body ?? { error: "not found" }), {
      status: body === undefined ? 404 : 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
}

const cap = capAnswering({
  "POST /api/v1/sessions/sess-128/snapshot": snapshot,
  "GET /api/v1/sessions/sess-128/snapshots": { snapshots: [snapshot] },
  "GET /api/v1/teams/team-1/templates": [template],
});

test("a checkpoint, a snapshot and a listed snapshot carry the API's bytes, and sizeBytes the same number", async () => {
  for (const s of [
    await cap.capsules.checkpoint("sess-128"),
    await cap.capsules.snapshots.create("sess-128", "before"),
    ...(await cap.capsules.listCheckpoints("sess-128")),
    ...(await cap.capsules.snapshots.list("sess-128")),
  ]) {
    assert.equal(s.bytes, 524288000);
    assert.equal(s.sizeBytes, 524288000);
  }
});

test("a saved template carries the API's bytes, and sizeBytes the same number", async () => {
  const [t] = await cap.templates.list();
  assert.equal(t?.bytes, 1073741824);
  assert.equal(t?.sizeBytes, 1073741824);
});

test("an answer without a size stays without one", async () => {
  const bare = capAnswering({ "POST /api/v1/sessions/sess-128/snapshot": { id: "snap-0" } });
  const s = await bare.capsules.checkpoint("sess-128");
  assert.equal(s.bytes, undefined);
  assert.equal(s.sizeBytes, undefined);
});
