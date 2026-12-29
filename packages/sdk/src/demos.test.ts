// BUG-94: a demo link made without a size uses 1c2g, which every plan runs (2c4g is refused for a free account).
// Over a fake fetch: no request leaves the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "./index.js";

test("a demo link without a size asks for 1c2g, and a size given is kept", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    if (u.pathname !== "/api/v1/demos" || init?.method !== "POST") throw new Error("unexpected " + u.pathname);
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: "demo-1", slug: "d1" }), { status: 201, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  await cap.demos.create({ name: "Walkthrough", templateId: "ubuntu-22.04-desktop" });
  await cap.demos.create({ name: "Big", templateId: "ubuntu-22.04-desktop", size: "4c8g" });
  assert.deepEqual(bodies.map((b) => b.size), ["1c2g", "4c8g"]);
});

// FEAT-105: a demo link can start from a saved template (snapshot) and open a page in the visitor's browser.
test("a demo link from a saved template sends the snapshot and start url, and needs no template", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    if (u.pathname !== "/api/v1/demos" || init?.method !== "POST") throw new Error("unexpected " + u.pathname);
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: "demo-1" }), { status: 201, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  await cap.demos.create({ name: "My app", snapshotId: "snap-1", startUrl: "http://localhost:8080" });
  await cap.demos.create({ name: "Plain", templateId: "ubuntu-22.04-desktop" });
  const [fromSnapshot, plain] = bodies;
  assert.ok(fromSnapshot && plain);
  assert.equal(fromSnapshot.snapshotId, "snap-1");
  assert.equal(fromSnapshot.startUrl, "http://localhost:8080");
  assert.ok(!("templateId" in fromSnapshot));
  assert.ok(!("snapshotId" in plain) && !("startUrl" in plain));
  await assert.rejects(() => cap.demos.create({ name: "Nothing" }), /templateId or a snapshotId/);
  assert.equal(bodies.length, 2);
});

// FEAT-140: a demo link can replay one of the team's skills on each visitor's capsule.
test("a demo link sends its start run, and a link without one sends none", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    if (u.pathname !== "/api/v1/demos" || init?.method !== "POST") throw new Error("unexpected " + u.pathname);
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: "demo-1" }), { status: 201, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  await cap.demos.create({
    name: "Try it", templateId: "ubuntu-22.04-desktop", permission: "read-only",
    startRun: { skill: "try-margin", endCapsule: true },
  });
  await cap.demos.create({ name: "Plain", templateId: "ubuntu-22.04-desktop" });
  const [withRun, plain] = bodies;
  assert.ok(withRun && plain);
  assert.deepEqual(withRun.startRun, { skill: "try-margin", endCapsule: true });
  assert.ok(!("startRun" in plain));
});
