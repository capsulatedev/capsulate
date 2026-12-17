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

test("the whole run counted: duration, actions and takeovers (FEAT-98)", () => {
  const out = renderResult({ ...base, totals: { durationMs: 2_460_000, actions: 2500, takeovers: 2 } });
  assert.match(out, /result https:\/\/capsulate\.dev\/results\/sess-1\n {2}ran 41 min · 2,500 actions · a person took the screen 2 times\n/);
  assert.match(renderResult({ ...base, totals: { durationMs: 42_000, actions: 1, takeovers: 1, partial: true } }), /ran 42 s · 1 action · a person took the screen once \(counts may miss steps\)/);
  assert.match(renderResult({ ...base, totals: { durationMs: 5_400_000, actions: 0, takeovers: 0 } }), /ran 1 h 30 min · 0 actions · no person took the screen/);
  assert.doesNotMatch(renderResult(base), /ran /);
});

test("every check held", () => {
  assert.match(renderResult({ ...base, checks: { total: 4, passed: 4, failed: 0, verdict: "passed" } }), /^✓ All 4 checks held/);
  assert.match(renderResult({ ...base, checks: { total: 1, passed: 1, failed: 0, verdict: "passed" } }), /^✓ The check held/);
});

// FEAT-85: the receipt and the undo on `cap result`, and `cap changes`.
test("a receipt lists what changed, folders with their number of files", async () => {
  const { renderChanges } = await import("./commands/computeruse.js");
  const out = renderChanges({
    since: "2026-12-15T10:00:00Z",
    at: "2026-12-15T10:05:00Z",
    final: false,
    files: [
      { path: "/home/ubuntu/app/node_modules", change: "added", files: 1204 },
      { path: "/home/ubuntu/old.txt", change: "removed" },
    ],
    settings: [{ path: "/etc/hosts", change: "changed" }],
    packages: [{ name: "jq", kind: "apt", change: "upgraded", version: "1.7", from: "1.6" }],
    counts: { files: 2, settings: 1, packages: 1 },
  });
  assert.match(out, /^What changed so far \(2 files, 1 settings, 1 packages\):/);
  assert.match(out, /\+ \/home\/ubuntu\/app\/node_modules {2}\(1204 files\)/);
  assert.match(out, /- \/home\/ubuntu\/old\.txt/);
  assert.match(out, /~ \/etc\/hosts/);
  assert.match(out, /\^ apt jq 1\.6 -> 1\.7/);
});

test("the result says how to undo, and where an undone run went", () => {
  const live = renderResult({ ...base, active: true, receipt: true, undo: { available: true } });
  assert.match(live, /What changed: cap changes sess-1/);
  assert.match(live, /cap undo sess-1 puts the computer back/);
  const undone = renderResult({ ...base, undo: { available: false, to: "sess-2" } });
  assert.match(undone, /Undone: the computer continues as sess-2/);
  assert.doesNotMatch(undone, /cap undo/);
});
