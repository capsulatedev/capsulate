// FEAT-17: the launch's network allowlist from --allow and --no-network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { egressFromFlags } from "./commands/capsules.js";

test("no flag keeps the default network", () => {
  assert.equal(egressFromFlags(undefined, undefined), undefined);
  assert.equal(egressFromFlags(undefined, true), undefined); // commander's default for --no-network
  assert.equal(egressFromFlags([], true), undefined);
});

test("--allow lists the destinations", () => {
  assert.deepEqual(egressFromFlags(["203.0.113.0/24", "198.51.100.7"], true), { allow: ["203.0.113.0/24", "198.51.100.7"] });
});

test("--no-network is an empty allowlist", () => {
  assert.deepEqual(egressFromFlags(undefined, false), { allow: [] });
});

test("--allow and --no-network together are refused", () => {
  assert.throws(() => egressFromFlags(["8.8.8.8"], false), /not both/);
});
