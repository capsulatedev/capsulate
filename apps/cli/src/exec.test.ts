// BUG-127: an exec that outlives its timeout answers exit code -1 with no output; cap says what happened.
import { test } from "node:test";
import assert from "node:assert/strict";
import { timedOutNote } from "./commands/capsules.js";

test("a finished command gets no note", () => {
  assert.equal(timedOutNote({}, 300), undefined);
  assert.equal(timedOutNote({ timedOut: false }), undefined);
});

test("a timed-out command says it still runs and how to give it longer", () => {
  const note = timedOutNote({ timedOut: true }, 60)!;
  assert.match(note, /^Timed out after 60 s: the command is still running in the capsule, and its output is not returned\./);
  assert.match(note, /Give it longer with --timeout \(at most 600\)/);
  assert.match(note, /in the background/);
  assert.match(note, /https:\/\/docs\.capsulate\.dev\/cli\)\.$/);
});

// BUG-131: past 90 s the command ran as a background job, so its output so far was printed and the rest goes on into
// the job's folder.
test("a long command that timed out says where the rest of its output goes", () => {
  const note = timedOutNote({ timedOut: true, outputDir: "/tmp/capsulate-exec-ab12" }, 300, "sess-9")!;
  assert.match(note, /^Timed out after 300 s: the command is still running in the capsule\. Its output so far is above;/);
  assert.match(note, /\/tmp\/capsulate-exec-ab12\/out and \/tmp\/capsulate-exec-ab12\/err/);
  assert.match(note, /\(cap exec sess-9 -- cat \/tmp\/capsulate-exec-ab12\/out\)\.$/);
  assert.doesNotMatch(note, /not returned/);
});

test("without --timeout the API's 30 s default is named", () => {
  assert.match(timedOutNote({ timedOut: true })!, /^Timed out after 30 s/);
});

test("at the 600 s maximum it does not suggest a longer --timeout", () => {
  const note = timedOutNote({ timedOut: true }, 600)!;
  assert.match(note, /^Timed out after 600 s/);
  assert.doesNotMatch(note, /--timeout/);
  assert.match(note, /Start it in the background/);
});
