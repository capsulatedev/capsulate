// BUG-121 (second fresh user walk, 2026-12-10): a refused second launch said "concurrent capsule limit reached (1)"
// in the CLI and gave no word that a purchase raises it, though the API sends that next step as "suggestion".
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate, CapsulateError } from "./index.js";

function capAnswering(status: number, body: unknown) {
  const fetchImpl = (async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
  return new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
}

const limit = {
  error: "not permitted by team policy: concurrent capsule limit reached (1)",
  code: "policy_denied",
  retryable: false,
  suggestion: "Free accounts run one capsule at a time. Destroy the one that is running, or buy credits to run more at once.",
};

test("a refusal's next step is in the error message, and still on the body", async () => {
  await assert.rejects(
    capAnswering(403, limit).capsules.create({ template: "ubuntu-22.04-headless", size: "1c2g" }),
    (e: unknown) => {
      assert.ok(e instanceof CapsulateError);
      assert.equal(
        e.message,
        "not permitted by team policy: concurrent capsule limit reached (1). Free accounts run one capsule at a time. Destroy the one that is running, or buy credits to run more at once.",
      );
      assert.equal((e.body as { suggestion?: string }).suggestion, limit.suggestion);
      return true;
    },
  );
});

test("a message without a next step reads as before", async () => {
  await assert.rejects(
    capAnswering(422, { error: "browser_error", message: 'LookupError: no element named "Buy"' }).capsules.create({
      template: "ubuntu-22.04-headless",
    }),
    (e: unknown) => e instanceof CapsulateError && e.message === 'LookupError: no element named "Buy"',
  );
});

test("a next step the message already holds is not said twice, and a blank one is ignored", async () => {
  await assert.rejects(
    capAnswering(403, { error: "limit reached. Buy credits.", suggestion: "Buy credits." }).capsules.create({ template: "x" }),
    (e: unknown) => e instanceof CapsulateError && e.message === "limit reached. Buy credits.",
  );
  await assert.rejects(
    capAnswering(403, { error: "limit reached", suggestion: "  " }).capsules.create({ template: "x" }),
    (e: unknown) => e instanceof CapsulateError && e.message === "limit reached",
  );
});
