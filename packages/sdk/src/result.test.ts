// FEAT-43: a run's result and the recording policy, over a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate, DESKTOP_SCREEN_SIZES, WINDOWS_DESKTOP_SCREEN_SIZES } from "./index.js";
import type { DesktopScreenSize } from "./index.js";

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

// FEAT-85: the receipt, the undo, and the team's recording switch.
test("receipt is sent when set, and left out to follow the server's default", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (_input: string | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ sessionId: "sess-1", status: "ACTIVE", receipt: true }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop", receipt: false });
  await cap.capsules.create({ template: "ubuntu-22.04-headless", receipt: true });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop" });
  assert.equal(bodies[0]!.receipt, false);
  assert.equal(bodies[1]!.receipt, true);
  assert.equal("receipt" in bodies[2]!, false);
});

// FEAT-87: the computer's language rides the launch as given; left out, nothing is sent.
test("timezone, locale and keyboard are sent when set", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (_input: string | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ sessionId: "sess-1", status: "ACTIVE" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop", timezone: "Asia/Tehran", locale: "fa_IR", keyboard: "ir" });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop" });
  assert.equal(bodies[0]!.timezone, "Asia/Tehran");
  assert.equal(bodies[0]!.locale, "fa_IR");
  assert.equal(bodies[0]!.keyboard, "ir");
  for (const k of ["timezone", "locale", "keyboard"]) assert.equal(k in bodies[1]!, false);
});

test("changes reads the run's receipt", async () => {
  const receipt = {
    since: "2026-12-15T10:00:00Z",
    at: "2026-12-15T10:05:00Z",
    final: false,
    files: [{ path: "/home/ubuntu/app/node_modules", change: "added", files: 1204 }],
    settings: [],
    packages: [{ name: "jq", kind: "apt", change: "added", version: "1.6-2" }],
    counts: { files: 1, settings: 0, packages: 1 },
  };
  const { cap, calls } = fakeApi(receipt);
  const r = await cap.capsules.changes("sess-1");
  assert.deepEqual(calls, ["GET /api/v1/sessions/sess-1/changes"]);
  assert.equal(r.files[0]!.files, 1204);
  assert.equal(r.packages[0]!.name, "jq");
});

test("undo returns the fresh capsule, and asks again with the same key while it is created", async () => {
  const seen: Array<{ path: string; key: string | null }> = [];
  let n = 0;
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    seen.push({ path: `${init?.method} ${u.pathname}`, key: new Headers(init?.headers).get("Idempotency-Key") });
    n++;
    const body =
      n === 1
        ? { status: "CREATING", retryAfterSec: 0 }
        : {
            undone: "sess-1",
            sessionId: "sess-2",
            resultUrl: "https://capsulate.dev/results/sess-2",
            capsule: { sessionId: "sess-2", status: "ACTIVE", templateId: "ubuntu-22.04-desktop", ephemeralPassword: "pw" },
          };
    return new Response(JSON.stringify(body), { status: n === 1 ? 202 : 201, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const fresh = await cap.capsules.undo("sess-1", { idempotencyKey: "undo-key-123" });
  assert.equal(fresh.id, "sess-2");
  assert.equal(fresh.data.resultUrl, "https://capsulate.dev/results/sess-2");
  assert.equal(fresh.data.status, "ACTIVE");
  assert.deepEqual(seen, [
    { path: "POST /api/v1/sessions/sess-1/undo", key: "undo-key-123" },
    { path: "POST /api/v1/sessions/sess-1/undo", key: "undo-key-123" },
  ]);
});

test("the team's recording switch, and the policy for a team", async () => {
  const calls: string[] = [];
  const puts: unknown[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${u.pathname}${u.search}`);
    if (init?.method === "PUT") puts.push(JSON.parse(String(init.body)));
    const body = u.pathname.endsWith("/recording")
      ? init?.method === "PUT"
        ? { recordRuns: null }
        : { recordRuns: false }
      : { desktopDefault: false, serverDefault: true, retentionDays: 14, receipts: true, team: "off" };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  assert.equal(await cap.recordings.teamSwitch(), false);
  assert.equal(await cap.recordings.setTeamSwitch(null), null);
  const p = await cap.recordings.policy("team-1");
  assert.equal(p.team, "off");
  assert.deepEqual(puts, [{ recordRuns: null }]);
  assert.deepEqual(calls, [
    "GET /api/v1/teams/team-1/recording",
    "PUT /api/v1/teams/team-1/recording",
    "GET /api/v1/recordings/policy?teamId=team-1",
  ]);
});

// FEAT-97: the recording's frame rate rides the launch and the record verb; left out, nothing is sent.
test("recordFps and recordings.start({ fps }) are sent when set", async () => {
  const sent: Array<{ path: string; body: unknown }> = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    sent.push({ path: new URL(String(input)).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ sessionId: "sess-1", status: "ACTIVE", recording: true, fps: 30 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop", record: true, recordFps: 30 });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop", record: true });
  const started = await cap.capsules.recordings.start("sess-1", { fps: 30 });
  await cap.capsules.recordings.start("sess-1");
  assert.equal((sent[0]!.body as Record<string, unknown>).recordFps, 30);
  assert.equal("recordFps" in (sent[1]!.body as Record<string, unknown>), false);
  assert.equal(sent[2]!.path, "/api/v1/sessions/sess-1/recordings/start");
  assert.deepEqual(sent[2]!.body, { fps: 30 });
  assert.equal(started.fps, 30);
  assert.equal(sent[3]!.body, undefined);
});

// FEAT-111: a Linux desktop's screen size rides the launch and the screen size verb with surface "desktop".
test("screen on create() and setScreenSize() send the desktop's width and height", async () => {
  const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    sent.push({ path: new URL(String(input)).pathname, body: init?.body ? JSON.parse(String(init.body)) : {} });
    return new Response(JSON.stringify({ sessionId: "sess-1", status: "ACTIVE", width: 1920, height: 1080, dpi: 96, changed: true, tookMs: 12 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop", screen: "1920x1080" });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop", screen: { width: 2560, height: 1440 } });
  await cap.capsules.create({ template: "ubuntu-22.04-desktop" });
  const r = await cap.capsules.setScreenSize("sess-1", "1920x1080");
  assert.deepEqual(sent[0]!.body.screen, { width: 1920, height: 1080 });
  assert.deepEqual(sent[1]!.body.screen, { width: 2560, height: 1440 });
  assert.equal("screen" in sent[2]!.body, false);
  assert.equal(sent[3]!.path, "/api/v1/sessions/sess-1/screen/size");
  assert.deepEqual(sent[3]!.body, { surface: "desktop", width: 1920, height: 1080 });
  assert.equal(r.changed, true);
  assert.equal(DESKTOP_SCREEN_SIZES.includes("1920x1080"), true);
  // A Windows desktop takes 7 of them, in the same order (FEAT-111 round 2).
  assert.deepEqual(DESKTOP_SCREEN_SIZES.filter((s) => WINDOWS_DESKTOP_SCREEN_SIZES.includes(s)), [...WINDOWS_DESKTOP_SCREEN_SIZES]);
  assert.equal(WINDOWS_DESKTOP_SCREEN_SIZES.length, 7);
  assert.equal(WINDOWS_DESKTOP_SCREEN_SIZES.includes("1366x768"), false);
  await assert.rejects(cap.capsules.setScreenSize("sess-1", "big" as DesktopScreenSize), /WIDTHxHEIGHT/);
  assert.equal(sent.length, 4);
});
