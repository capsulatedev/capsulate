// FEAT-91 slice 3: the team's webhooks and verifyWebhook, over a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate, verifyWebhook, WebhookVerificationError } from "./index.js";

type Call = { method: string; path: string; body: unknown };

function fakeApi(handler: (c: Call) => { status?: number; body?: unknown }) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const call: Call = { method: init?.method || "GET", path: u.pathname.replace(/^\/api\/v1/, ""), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = handler(call);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { cap: new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" }), calls };
}

// The Standard Webhooks reference vector: what any Standard Webhooks sender signs, verifyWebhook accepts.
const VECTOR = {
  secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", // gitleaks:allow (the public Standard Webhooks test vector, not a secret)
  id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
  ts: "1614265330",
  sig: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
  body: '{"test": 2432232314}',
};
const at = new Date(1614265330 * 1000);

test("verifyWebhook accepts the Standard Webhooks vector, from Node or Fetch headers", async () => {
  const node = { "Webhook-Id": VECTOR.id, "webhook-timestamp": VECTOR.ts, "webhook-signature": `v1,b2xk ${VECTOR.sig}` };
  const ev = await verifyWebhook(VECTOR.secret, node, VECTOR.body, { now: at });
  assert.deepEqual(ev, { test: 2432232314 });
  const fetchHeaders = new Headers({ "webhook-id": VECTOR.id, "webhook-timestamp": VECTOR.ts, "webhook-signature": VECTOR.sig });
  assert.deepEqual(await verifyWebhook(VECTOR.secret, fetchHeaders, new TextEncoder().encode(VECTOR.body), { now: new Date(at.getTime() + 200_000) }), { test: 2432232314 });
});

test("verifyWebhook refuses a changed body, another secret, a stale stamp and missing headers", async () => {
  const h = { "webhook-id": VECTOR.id, "webhook-timestamp": VECTOR.ts, "webhook-signature": VECTOR.sig };
  await assert.rejects(verifyWebhook(VECTOR.secret, h, '{"test": 1}', { now: at }), WebhookVerificationError);
  await assert.rejects(verifyWebhook("whsec_" + btoa("another secret of thirty two bytes"), h, VECTOR.body, { now: at }), /no signature matches/);
  await assert.rejects(verifyWebhook(VECTOR.secret, h, VECTOR.body, { now: new Date(at.getTime() + 301_000) }), /tolerance/);
  await assert.rejects(verifyWebhook(VECTOR.secret, { "webhook-id": VECTOR.id }, VECTOR.body, { now: at }), /missing/);
  await assert.rejects(verifyWebhook(VECTOR.secret, { ...h, "webhook-timestamp": "soon" }, VECTOR.body, { now: at }), /not a number/);
});

test("verifyWebhook refuses an empty or missing secret with its own error", async () => {
  // An empty key is a key anyone can sign with. Web Crypto already refuses a zero-length HMAC key, but with a
  // DataError a caller who catches WebhookVerificationError does not expect; an unset variable must not get further.
  const { createHmac } = await import("node:crypto");
  const body = '{"type":"capsule.ask","data":{}}';
  const ts = String(Math.floor(at.getTime() / 1000));
  const sig = "v1," + createHmac("sha256", Buffer.alloc(0)).update(`msg_1.${ts}.${body}`).digest("base64");
  const h = { "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": sig };
  for (const secret of ["", "whsec_", undefined as unknown as string]) {
    await assert.rejects(verifyWebhook(secret, h, body, { now: at }), (e: unknown) => e instanceof WebhookVerificationError && /no webhook secret/.test((e as Error).message));
  }
});

test("webhooks: list, create, rotate, test, deliveries and delete on the team", async () => {
  const hook = { id: "wh_1", url: "https://hooks.example.com/c", events: ["capsule.ask"], createdAt: "2026-12-15T12:00:00Z" };
  const { cap, calls } = fakeApi((c) => {
    if (c.method === "GET" && c.path.endsWith("/webhooks")) return { body: { webhooks: [hook], events: ["capsule.ask"] } };
    if (c.method === "POST" && c.path.endsWith("/webhooks")) return { status: 201, body: { ...hook, secret: "whsec_abc" } };
    if (c.path.endsWith("/rotate")) return { body: { ...hook, secret: "whsec_def", previousSecretValidUntil: "2026-12-16T12:00:00Z" } };
    if (c.path.endsWith("/test")) return { body: { ok: true, delivery: { id: "msg_1", type: "webhook.test", status: "delivered", attempts: 1, createdAt: "x" } } };
    if (c.path.endsWith("/deliveries")) return { body: { deliveries: [{ id: "msg_1", type: "capsule.ask", status: "pending", attempts: 2, createdAt: "x" }] } };
    if (c.method === "DELETE") return { status: 204 };
    return { status: 404, body: {} };
  });
  assert.deepEqual(await cap.webhooks.list(), [hook]);
  const created = await cap.webhooks.create({ url: hook.url, events: ["capsule.ask"], description: "pager" });
  assert.equal(created.secret, "whsec_abc");
  assert.deepEqual(calls[1], { method: "POST", path: "/teams/team-1/webhooks", body: { url: hook.url, events: ["capsule.ask"], description: "pager" } });
  assert.equal((await cap.webhooks.rotateSecret("wh_1")).secret, "whsec_def");
  assert.equal((await cap.webhooks.test("wh_1")).ok, true);
  assert.equal((await cap.webhooks.deliveries("wh_1"))[0]?.attempts, 2);
  await cap.webhooks.delete("wh_1", "team-2");
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    [
      "GET /teams/team-1/webhooks",
      "POST /teams/team-1/webhooks",
      "POST /teams/team-1/webhooks/wh_1/rotate",
      "POST /teams/team-1/webhooks/wh_1/test",
      "GET /teams/team-1/webhooks/wh_1/deliveries",
      "DELETE /teams/team-2/webhooks/wh_1",
    ],
  );
});
