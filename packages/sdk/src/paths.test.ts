// An id of "." or ".." passes encodeURIComponent unchanged, and the URL parser then resolves it as a
// dot segment: snapshots.delete(sessionId, "..") became DELETE /api/v1/sessions/{id}/, the route that
// destroys the capsule. The SDK refuses such a path before anything is sent. Over a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate, CapsulateError } from "./index.js";

function fakeApi() {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  return { cap, calls };
}

async function refused(p: Promise<unknown>): Promise<CapsulateError> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof CapsulateError, "a CapsulateError");
    return err;
  }
  assert.fail("the call should have been refused");
}

test("deleting a snapshot named '..' never reaches the capsule's own DELETE route", async () => {
  const { cap, calls } = fakeApi();
  const err = await refused(cap.capsules.snapshots.delete("sess-A", ".."));
  assert.match(err.message, /"\." or "\.\."/);
  assert.deepEqual(calls, [], "nothing was sent");
});

test("ids that are dot segments are refused on every route shape", async () => {
  const { cap, calls } = fakeApi();
  await refused(cap.capsules.destroy(".."));
  await refused(cap.capsules.get("."));
  await refused(cap.apiKeys.revoke(".."));
  await refused(cap.volumes.detach("sess-A", ".."));
  // publicPort is typed number, but JavaScript callers and tool inputs can pass anything.
  await refused(cap.ports.remove("sess-A", "../../teams/team-1/api-keys/key-1" as unknown as number));
  await refused(cap.ports.remove("sess-A", "%2e%2e" as unknown as number));
  await refused(cap.ports.remove("sess-A", ".%2E" as unknown as number));
  assert.deepEqual(calls, [], "nothing was sent");
});

test("ids that merely contain dots still work", async () => {
  const { cap, calls } = fakeApi();
  await cap.capsules.destroy("sess.1");
  await cap.capsules.snapshots.delete("sess-A", "...");
  await cap.capsules.snapshots.delete("sess-A", "snap..1");
  assert.deepEqual(calls, [
    "DELETE /api/v1/sessions/sess.1",
    "DELETE /api/v1/sessions/sess-A/snapshots/...",
    "DELETE /api/v1/sessions/sess-A/snapshots/snap..1",
  ]);
});
