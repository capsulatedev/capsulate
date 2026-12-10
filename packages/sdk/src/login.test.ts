// SEC-151: the API gives an API key a capsule's login (SSH key, certificate, desktop password) in the launch's answer
// only, never on a read. launch() reads the capsule until it is ACTIVE, so it keeps the login the launch gave.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "./index.js";

const login = { ephemeralUsername: "capsule", ephemeralSshKey: "PRIVATE-KEY", ephemeralSshCert: "CERT", ephemeralPassword: "PASSWORD" };

function fakeApi(reads: Array<Record<string, unknown>>) {
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if ((init?.method ?? "GET") === "POST" && u.pathname === "/api/v1/sessions") {
      return json(201, { sessionId: "sess-l1", status: "PROVISIONING", ...login });
    }
    if (u.pathname === "/api/v1/sessions/sess-l1") return json(200, reads.shift() ?? { sessionId: "sess-l1", status: "ACTIVE" });
    throw new Error("unexpected " + u.pathname);
  }) as typeof fetch;
  return new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
}

test("launch keeps the launch's login when the reads leave it out", async () => {
  const cap = fakeApi([{ sessionId: "sess-l1", status: "PROVISIONING" }, { sessionId: "sess-l1", status: "ACTIVE", connectionPortSsh: 33002 }]);
  const c = await cap.capsules.launch({ template: "ubuntu-22.04-desktop" }, { intervalMs: 1 });
  assert.equal(c.status, "ACTIVE");
  assert.equal(c.data.connectionPortSsh, 33002, "the read's fields are taken");
  assert.equal(c.data.ephemeralSshKey, "PRIVATE-KEY");
  assert.equal(c.data.ephemeralSshCert, "CERT");
  assert.equal(c.data.ephemeralPassword, "PASSWORD");
});

test("a read that carries a login replaces the old one", async () => {
  const cap = fakeApi([{ sessionId: "sess-l1", status: "ACTIVE", ephemeralSshKey: "NEW-KEY", ephemeralPassword: "NEW-PASSWORD" }]);
  const c = await cap.capsules.launch({ template: "ubuntu-22.04-desktop" }, { intervalMs: 1 });
  assert.equal(c.data.ephemeralSshKey, "NEW-KEY");
  assert.equal(c.data.ephemeralPassword, "NEW-PASSWORD");
  assert.equal(c.data.ephemeralSshCert, "CERT", "a field the read left out keeps the launch's");
});
