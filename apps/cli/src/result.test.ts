// FEAT-43: `cap result <id>` prints the verdict, each step with its check, and the recordings.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunResult } from "@capsulate/sdk";
import { renderResult } from "./commands/computeruse.js";

const base: RunResult = {
  sessionId: "sess-1",
  resultUrl: "https://capsulate.dev/results/sess-1",
  templateId: "ubuntu-22.04-desktop",
  status: "TERMINATED",
  active: false,
  createdAt: "2026-12-09T10:00:00Z",
  recorded: true,
  checks: { total: 3, passed: 2, failed: 1, verdict: "failed" },
  steps: [
    { at: "2026-12-09T10:01:00Z", action: "capsule_exec", detail: { cmd: "make test", exitCode: 0 } },
    {
      at: "2026-12-09T10:02:00Z",
      action: "capsule_actions",
      detail: {
        completed: 2,
        total: 3,
        stopReason: "check_failed",
        steps: [
          { i: 0, do: "click", ok: true, ms: 40, check: { do: "text_visible", ok: true } },
          { i: 2, do: "key", ok: false, ms: 20, code: "check_failed", check: { do: "window_title", ok: false } },
        ],
      },
    },
  ],
  stepsFrom: "stored",
  recordings: [
    { id: "rec-v", sessionId: "sess-1", kind: "video", bytes: 2048, expiresAt: "2026-12-23T10:05:00Z", path: "/x" },
  ],
};

test("the verdict, the steps with their checks, and when the recording goes", () => {
  const out = renderResult(base);
  assert.match(out, /^✗ 1 of 3 checks failed/);
  assert.match(out, /result https:\/\/capsulate\.dev\/results\/sess-1/);
  assert.match(out, /10:01:00 {2}exec {2}make test/);
  assert.match(out, /run actions {2}2 of 3 steps, stopped: check_failed/);
  assert.match(out, /✓ click 40 ms {2}check text_visible held/);
  assert.match(out, /✗ key 20 ms check_failed {2}check window_title failed/);
  assert.match(out, /rec-v {2}video {2}2\.0 KB {2}deleted on 2026-12-23/);
});

test("a run with no checks and no steps says so", () => {
  const out = renderResult({ ...base, active: true, checks: { total: 0, passed: 0, failed: 0, verdict: "none" }, steps: [], recordings: [], recording: { startedAt: "x", owner: "launch" } });
  assert.match(out, /^· No checks ran/);
  assert.match(out, /running {2}recording the screen/);
  assert.match(out, /Steps \(0, stored\):\n {2}\(none\)/);
  assert.doesNotMatch(out, /Recordings:/);
});

test("every check held", () => {
  assert.match(renderResult({ ...base, checks: { total: 4, passed: 4, failed: 0, verdict: "passed" } }), /^✓ All 4 checks held/);
  assert.match(renderResult({ ...base, checks: { total: 1, passed: 1, failed: 0, verdict: "passed" } }), /^✓ The check held/);
});
