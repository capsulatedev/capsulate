// BUG-127 (first design partner, 2026-12-11): `cap exec --timeout 300` stopped waiting after 2 minutes with
// "This operation was aborted", while the command ran on in the capsule. Every request was cut by the client's
// 120 s timeout, whatever the exec asked the API to wait. An exec now waits as long as its own timeout asks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate, CapsulateError } from "./index.js";
import { execWaitMs, EXEC_ANSWER_MARGIN_MS } from "./interaction.js";

type Pending = { signal: AbortSignal; body: Record<string, unknown> | undefined; answer: (body: unknown) => void };

/** A fetch that answers only when the test says so, and fails the way fetch does when its signal aborts. */
function heldFetch() {
  const calls: Pending[] = [];
  const fetchImpl = ((_url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init!.signal!;
      signal.addEventListener("abort", () => reject(new DOMException("This operation was aborted", "AbortError")));
      calls.push({
        signal,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        answer: (body) =>
          resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })),
      });
    })) as typeof fetch;
  return { fetchImpl, calls };
}

function client(fetchImpl: typeof fetch, timeoutMs?: number) {
  return new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1", timeoutMs });
}

const done = { stdout: "ok\n", stderr: "", exitCode: 0, durationMs: 200_000 };

test("an exec waits for its own timeout plus the margin, not the client's 120 s", () => {
  assert.equal(EXEC_ANSWER_MARGIN_MS, 30_000);
  assert.equal(execWaitMs(undefined), 60_000, "the API's default of 30 s");
  assert.equal(execWaitMs(300), 330_000);
  assert.equal(execWaitMs(600), 630_000);
  assert.equal(execWaitMs(5000), 630_000, "past the API's 600 s maximum (the API refuses it at once)");
  for (const none of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(execWaitMs(none), 60_000, String(none));
});

test("cap exec --timeout 300 still has its answer after 2 minutes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { fetchImpl, calls } = heldFetch();
  const pending = client(fetchImpl).capsules.exec("sess-1", ["sleep", "200"], { timeoutSec: 300 });
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.body?.timeoutSec, 300, "the API is asked for 300 s");
  t.mock.timers.tick(121_000);
  assert.equal(calls[0]!.signal.aborted, false, "cut at the client's 120 s, as before the fix");
  t.mock.timers.tick(79_000);
  calls[0]!.answer(done);
  assert.deepEqual(await pending, done);
});

test("an exec whose answer never comes stops waiting after its timeout plus the margin, and says so", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { fetchImpl, calls } = heldFetch();
  const pending = client(fetchImpl).capsules.exec("sess-1", ["sleep", "999"], { timeoutSec: 300 });
  await Promise.resolve();
  t.mock.timers.tick(329_999);
  assert.equal(calls[0]!.signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(calls[0]!.signal.aborted, true);
  await assert.rejects(pending, (e: unknown) => {
    assert.ok(e instanceof CapsulateError);
    assert.equal(e.status, 0);
    assert.match(e.message, /No answer to POST \/sessions\/sess-1\/exec within 330 s: the client stopped waiting/);
    return true;
  });
});

test("run passes its timeout through, so cap run --timeout 600 waits too", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { fetchImpl, calls } = heldFetch();
  const pending = client(fetchImpl).capsules.run("sess-1", "import time; time.sleep(500)", { lang: "python", timeoutSec: 600 });
  await Promise.resolve();
  assert.equal(calls[0]!.body?.timeoutSec, 600);
  t.mock.timers.tick(600_000);
  assert.equal(calls[0]!.signal.aborted, false);
  calls[0]!.answer(done);
  assert.deepEqual(await pending, done);
});

test("a longer client timeout is never shortened by an exec", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { fetchImpl, calls } = heldFetch();
  const pending = client(fetchImpl, 900_000).capsules.exec("sess-1", ["true"]);
  await Promise.resolve();
  t.mock.timers.tick(899_000);
  assert.equal(calls[0]!.signal.aborted, false);
  calls[0]!.answer(done);
  await pending;
});

test("every other call keeps the client's timeout, and its error says the client stopped waiting", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { fetchImpl, calls } = heldFetch();
  const pending = client(fetchImpl).capsules.get("sess-1");
  await Promise.resolve();
  t.mock.timers.tick(120_000);
  assert.equal(calls[0]!.signal.aborted, true);
  await assert.rejects(pending, /No answer to GET \/sessions\/sess-1 within 120 s/);
});
