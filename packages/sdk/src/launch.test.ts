// Launch idempotency (2026-10-10): create() sends an Idempotency-Key and asks again with it while the API says the
// capsule is still being created, or when a gateway drops the request. Over a fake fetch, with the pauses shortened.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate, CapsulateError } from "./index.js";

type Answer = { status: number; body?: unknown } | "network";

function fakeLaunchApi(answers: Answer[]) {
  const keys: string[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    if (u.pathname !== "/api/v1/sessions") throw new Error("unexpected " + u.pathname);
    keys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
    const a = answers.shift();
    if (!a) throw new Error("no more answers");
    if (a === "network") throw new TypeError("fetch failed");
    return new Response(a.body === undefined ? "" : JSON.stringify(a.body), {
      status: a.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  return { cap, keys };
}

const capsule = { sessionId: "sess-w1", status: "ACTIVE", templateId: "windows-server-2022-desktop" };
const creating = { status: "CREATING", retryAfterSec: 0.01 };

test("a launch still creating is asked again with the same key until the capsule comes", async () => {
  const { cap, keys } = fakeLaunchApi([
    { status: 202, body: creating },
    { status: 202, body: creating },
    { status: 201, body: capsule },
  ]);
  const c = await cap.capsules.create({ template: "windows-server-2022-desktop", size: "2c4g" });
  assert.equal(c.id, "sess-w1");
  assert.equal(keys.length, 3);
  assert.ok(keys[0]!.length >= 8, "a key is always sent");
  assert.ok(keys.every((k) => k === keys[0]), "every attempt carries the same key");
});

test("a launch a gateway dropped is asked again with the same key", async () => {
  const { cap, keys } = fakeLaunchApi([{ status: 524, body: "timeout" }, { status: 201, body: capsule }]);
  const c = await cap.capsules.create({ template: "ubuntu-22.04-desktop", size: "2c4g", idempotencyKey: "my-key-0001" });
  assert.equal(c.id, "sess-w1");
  assert.deepEqual(keys, ["my-key-0001", "my-key-0001"]);
});

test("a refused launch is not asked again", async () => {
  const { cap, keys } = fakeLaunchApi([{ status: 503, body: { error: "no capacity", code: "no_capacity", retryable: true } }]);
  await assert.rejects(cap.capsules.create({ template: "ubuntu-22.04-desktop", size: "2c4g" }), (e: unknown) => {
    assert.ok(e instanceof CapsulateError);
    assert.equal(e.status, 503);
    return true;
  });
  assert.equal(keys.length, 1);
});

test("a network that keeps failing before any answer gives up", async (t) => {
  t.mock.timers?.enable?.({ apis: ["setTimeout"] });
  const { cap, keys } = fakeLaunchApi(["network", "network", "network", "network", "network", "network"]);
  const p = cap.capsules.create({ template: "ubuntu-22.04-desktop", size: "2c4g" });
  const failed = assert.rejects(p, (e: unknown) => e instanceof CapsulateError && e.status === 0);
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setImmediate(r));
    t.mock.timers?.tick?.(10_000);
  }
  await failed;
  assert.equal(keys.length, 5, "four retries after the first try, then the error");
});

test("a launch still creating at the deadline names its key", async () => {
  const { cap } = fakeLaunchApi([{ status: 202, body: creating }, { status: 202, body: creating }]);
  await assert.rejects(
    cap.capsules.create({ template: "windows-server-2022-desktop", size: "2c4g", idempotencyKey: "key-at-deadline", createTimeoutMs: 1 }),
    (e: unknown) => e instanceof CapsulateError && e.status === 202 && e.message.includes("key-at-deadline"),
  );
});

test("a rollback asks again with one key while the restore is still being created", async () => {
  const restored = { sessionId: "sess-w2", status: "ACTIVE", templateId: "windows-server-2022-desktop" };
  const { cap, keys } = fakeLaunchApi([
    { status: 201, body: capsule },
    { status: 202, body: creating },
    { status: 524, body: "timeout" },
    { status: 201, body: restored },
  ]);
  const c = await cap.capsules.create({ template: "windows-server-2022-desktop", size: "2c4g" });
  const r = await c.rollback("snap-1", { destroyCurrent: false });
  assert.equal(r.id, "sess-w2");
  assert.equal(keys.length, 4);
  assert.notEqual(keys[1], keys[0], "the rollback is a launch of its own");
  assert.ok(keys[1] === keys[2] && keys[2] === keys[3], "the rollback asks again with its one key");
});

test("a launch carries its network allowlist, an empty one included", async () => {
  const bodies: unknown[] = [];
  const fetchImpl = (async (_input: string | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ ...capsule, egress: { allow: ["203.0.113.0/24"] } }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const c = await cap.capsules.create({ template: "ubuntu", size: "1c2g", egress: { allow: ["203.0.113.0/24"] } });
  await cap.capsules.create({ template: "ubuntu", size: "1c2g", egress: { allow: [] } });
  await cap.capsules.create({ template: "ubuntu", size: "1c2g" });
  assert.deepEqual((bodies[0] as { egress?: unknown }).egress, { allow: ["203.0.113.0/24"] });
  assert.deepEqual((bodies[1] as { egress?: unknown }).egress, { allow: [] }, "an empty list means no network and is sent");
  assert.equal((bodies[2] as { egress?: unknown }).egress, undefined, "no policy, no field");
  assert.deepEqual(c.data.egress, { allow: ["203.0.113.0/24"] });
});

test("a launch asks for a persistent computer and its idle minutes, and refuses idle minutes alone", async () => {
  const bodies: unknown[] = [];
  const fetchImpl = (async (_input: string | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ ...capsule, persistent: true, idleMinutes: 30 }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const c = await cap.capsules.create({ template: "ubuntu", size: "1c2g", persistent: true, idleMinutes: 30 });
  await cap.capsules.create({ template: "ubuntu", size: "1c2g", persistent: true });
  await cap.capsules.create({ template: "ubuntu", size: "1c2g" });
  assert.equal((bodies[0] as { persistent?: unknown }).persistent, true);
  assert.equal((bodies[0] as { idleMinutes?: unknown }).idleMinutes, 30);
  assert.equal((bodies[1] as { idleMinutes?: unknown }).idleMinutes, undefined, "the server's default (15) applies");
  assert.equal((bodies[2] as { persistent?: unknown }).persistent, undefined, "not persistent, no field");
  assert.equal(c.data.persistent, true);
  assert.equal(c.data.idleMinutes, 30);
  await assert.rejects(
    cap.capsules.create({ template: "ubuntu", size: "1c2g", idleMinutes: 30 }),
    (e: unknown) => e instanceof CapsulateError && /persistent: true/.test(e.message),
  );
  assert.equal(bodies.length, 3, "nothing is sent for idle minutes without persistent");
});

// FEAT-34: with an API key and no team configured, a launch goes straight to POST /sessions; the API fills in the
// key's team. A signed-in user (a token) still looks the team up once.
function recordingFetch(teams = [{ id: "team-from-list" }]) {
  const calls: { path: string; body?: Record<string, unknown> }[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push({ path: `${init?.method ?? "GET"} ${u.pathname}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const body = u.pathname === "/api/v1/teams" ? teams : capsule;
    return new Response(JSON.stringify(body), { status: u.pathname === "/api/v1/teams" ? 200 : 201, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("an API-key launch with no team set makes one request and names no team", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl });
  await cap.capsules.create({ template: "ubuntu", size: "1c2g" });
  assert.deepEqual(calls.map((c) => c.path), ["POST /api/v1/sessions"]);
  assert.equal(calls[0]!.body!.teamId, undefined);
  assert.equal(calls[0]!.body!.templateId, "ubuntu");
});

test("a configured or explicit team is still sent", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-cfg" });
  await cap.capsules.create({ template: "ubuntu" });
  await cap.capsules.create({ template: "ubuntu", teamId: "team-arg" });
  assert.deepEqual(calls.map((c) => c.body?.teamId), ["team-cfg", "team-arg"]);
});

test("a signed-in user's launch still looks the team up, once", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const cap = new Capsulate({ token: "eyJ.test.token", baseUrl: "https://api.example.test", fetch: fetchImpl });
  await cap.capsules.create({ template: "ubuntu" });
  await cap.capsules.create({ template: "ubuntu" });
  assert.deepEqual(calls.map((c) => c.path), ["GET /api/v1/teams", "POST /api/v1/sessions", "POST /api/v1/sessions"]);
  assert.equal(calls[1]!.body!.teamId, "team-from-list");
});

// FEAT-34 step 5: a plain headless launch answers once commands run; waitFor "ssh" asks to answer only once SSH works.
// The capsule says how ready it is while its login is still finishing.
test("a launch can ask to wait for SSH, and the capsule carries its readiness", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (_input: string | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ ...capsule, ready: { exec: true, ssh: false, console: false } }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const c = await cap.capsules.create({ template: "ubuntu", size: "1c2g" });
  await cap.capsules.create({ template: "ubuntu", size: "1c2g", waitFor: "ssh" });
  assert.equal(bodies[0]?.waitFor, undefined, "the server's default applies");
  assert.equal(bodies[1]?.waitFor, "ssh");
  assert.deepEqual(c.data.ready, { exec: true, ssh: false, console: false });
});
