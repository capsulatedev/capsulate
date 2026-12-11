// BUG-127: an exec that outlives its timeout answers exit code -1 with no output; cap says what happened.
import { test } from "node:test";
import assert from "node:assert/strict";
import { timedOutNote } from "./commands/capsules.js";

test("a finished command gets no note", () => {
  assert.equal(timedOutNote({}, 300), undefined);
  assert.equal(timedOutNote({ timedOut: false }), undefined);
});

test("a timed-out command says it still runs and how to give it longer", () => {
  const note = timedOutNote({ timedOut: true }, 120)!;
  assert.match(note, /^Timed out after 120 s: the command is still running in the capsule, and its output is not returned\./);
  assert.match(note, /--timeout \(at most 600\)/);
  assert.match(note, /in the background/);
  assert.match(note, /https:\/\/docs\.capsulate\.dev\/cli\)\.$/);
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
