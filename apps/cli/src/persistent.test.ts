// FEAT-14: --persistent and --idle-minutes on a launch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { idleMinutesFromFlags } from "./commands/capsules.js";

test("no --idle-minutes leaves the server's default", () => {
  assert.equal(idleMinutesFromFlags(undefined, undefined), undefined);
  assert.equal(idleMinutesFromFlags(true, undefined), undefined);
});

test("--idle-minutes with --persistent is a whole number from 5 to 1440", () => {
  assert.equal(idleMinutesFromFlags(true, "30"), 30);
  assert.equal(idleMinutesFromFlags(true, "5"), 5);
  assert.equal(idleMinutesFromFlags(true, "1440"), 1440);
  for (const bad of ["4", "1441", "7.5", "ten", ""]) {
    assert.throws(() => idleMinutesFromFlags(true, bad), /5 to 1440/, bad);
  }
});

test("--idle-minutes without --persistent is refused", () => {
  assert.throws(() => idleMinutesFromFlags(undefined, "30"), /only with --persistent/);
});
