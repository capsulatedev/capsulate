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

test("an exec waits for its own timeout even past a shorter client timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { fetchImpl, calls } = heldFetch();
  const pending = client(fetchImpl, 60_000).capsules.exec("sess-1", ["sleep", "85"], { timeoutSec: 90 });
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.body?.timeoutSec, 90, "the API is asked for 90 s");
  t.mock.timers.tick(61_000);
  assert.equal(calls[0]!.signal.aborted, false, "cut at the client's 60 s, as before the fix");
  t.mock.timers.tick(25_000);
  calls[0]!.answer(done);
  assert.deepEqual(await pending, done);
});

test("an exec whose answer never comes stops waiting after its timeout plus the margin, and says so", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { fetchImpl, calls } = heldFetch();
  const pending = client(fetchImpl, 30_000).capsules.exec("sess-1", ["sleep", "999"], { timeoutSec: 60 });
  await Promise.resolve();
  t.mock.timers.tick(89_999);
  assert.equal(calls[0]!.signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(calls[0]!.signal.aborted, true);
  await assert.rejects(pending, (e: unknown) => {
    assert.ok(e instanceof CapsulateError);
    assert.equal(e.status, 0);
    assert.match(e.message, /No answer to POST \/sessions\/sess-1\/exec within 90 s: the client stopped waiting/);
    return true;
  });
});

test("run passes its timeout through: 600 s starts a background job with the python command (BUG-131)", async () => {
  const { fetchImpl, calls } = heldFetch();
  const code = "import time; time.sleep(500)";
  const pending = client(fetchImpl).capsules.run("sess-1", code, { lang: "python", timeoutSec: 600 });
  await new Promise((r) => setImmediate(r));
  assert.equal(calls[0]!.body?.timeoutSec, 30, "the start is short");
  assert.deepEqual((calls[0]!.body?.cmd as string[]).slice(-3), ["python3", "-c", code]);
  // A capsule that cannot start a job answers without our header: the command then takes one call.
  calls[0]!.answer({ stdout: "", stderr: "", exitCode: 1 });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls[1]!.body?.cmd, ["python3", "-c", code]);
  assert.equal(calls[1]!.body?.timeoutSec, 600);
  calls[1]!.answer(done);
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

// BUG-131 (live check of 0.8.2, 2026-12-11): through api.capsulate.dev a 200 s exec got Cloudflare's 524 at 126 s, as a
// bare "Request failed with status 524", while the command ran on. Linux commands past 90 s now run as jobs
// (longexec.test.ts); a single call that still meets the edge (a long Windows program) says what happened.
function answering(status: number, body: unknown) {
  const fetchImpl = (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as typeof fetch;
  return client(fetchImpl);
}

test("an exec the edge gave up on (524) says the command still runs and to use the background", async () => {
  await assert.rejects(answering(524, "error code: 524").capsules.exec("sess-1", ["powershell.exe", "-Command", "Start-Sleep 200"], { timeoutSec: 300 }), (e: unknown) => {
    assert.ok(e instanceof CapsulateError);
    assert.equal(e.status, 524, "the status is kept");
    assert.match(e.message, /gateway stopped waiting for this command \(HTTP 524\)/);
    assert.match(e.message, /one call through api\.capsulate\.dev ends after about 2 minutes/);
    assert.match(e.message, /still running in the capsule/);
    assert.match(e.message, /in the background/);
    assert.match(e.message, /Start-Process/);
    assert.equal(e.request.path, "/sessions/sess-1/exec");
    return true;
  });
});

test("a 504 reads the same, and run goes through it too", async () => {
  await assert.rejects(answering(504, "Gateway Timeout").capsules.run("sess-1", "sleep 80", { timeoutSec: 90 }), (e: unknown) =>
    e instanceof CapsulateError && e.status === 504 && /gateway stopped waiting/.test(e.message),
  );
});

test("the API's own 502 for a refused command keeps its message", async () => {
  await assert.rejects(answering(502, "Exec failed: guest agent not ready").capsules.exec("sess-1", ["true"]), (e: unknown) =>
    e instanceof CapsulateError && e.status === 502 && e.message === "Exec failed: guest agent not ready",
  );
});
