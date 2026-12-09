// FEAT-43: a run's result and the recording policy, over a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "./index.js";

function fakeApi(body: unknown) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${u.pathname}`);
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  return { cap, calls };
}

test("capsules.result reads the run's result", async () => {
  const { cap, calls } = fakeApi({
    sessionId: "sess-1",
    resultUrl: "https://capsulate.dev/results/sess-1",
    checks: { total: 2, passed: 1, failed: 1, verdict: "failed" },
    steps: [],
    stepsFrom: "stored",
    recordings: [],
  });
  const r = await cap.capsules.result("sess-1");
  assert.deepEqual(calls, ["GET /api/v1/sessions/sess-1/result"]);
  assert.equal(r.checks.verdict, "failed");
  assert.equal(r.resultUrl, "https://capsulate.dev/results/sess-1");
});

test("recordings.policy reads the server's recording policy", async () => {
  const { cap, calls } = fakeApi({ desktopDefault: true, retentionDays: 14 });
  const p = await cap.recordings.policy();
  assert.deepEqual(calls, ["GET /api/v1/recordings/policy"]);
  assert.deepEqual(p, { desktopDefault: true, retentionDays: 14 });
});

test("record: false is sent, so a run can opt out of the server's recording default", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const capsule = { sessionId: "sess-1", status: "ACTIVE", recorded: false, resultUrl: "https://capsulate.dev/results/sess-1" };
    return new Response(JSON.stringify(capsule), { status: 201, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const off = await cap.capsules.create({ template: "ubuntu-22.04-desktop", record: false });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop", record: true });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop" });
  assert.equal(bodies[0]!.record, false);
  assert.equal(bodies[1]!.record, true);
  assert.equal("record" in bodies[2]!, false, "left out, the server's default applies");
  assert.equal(off.data.resultUrl, "https://capsulate.dev/results/sess-1");
  assert.equal(off.data.recorded, false);
});
