// The examples install the client packages from npm by their caret range. On 0.x a caret stays inside the minor
// (^0.3.0 never reaches 0.9.0), so an example that is not bumped with a release keeps a newcomer on an old client.
// Seen 2026-12-18: three examples still asked for ^0.3.0 or ^0.4.0 after the 0.9.0 release. This test fails until
// every example asks for the minor this repository is at.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

// From dist/ (where the tests run) up to the repository root.
const root = new URL("../../../", import.meta.url);
const examplesDir = new URL("examples/", root);

const readJson = (u: URL) => JSON.parse(readFileSync(u, "utf8")) as Record<string, unknown>;

/** The versions of the client packages in this repository, by package name. */
function workspaceVersions(): Map<string, string> {
  const out = new Map<string, string>();
  for (const dir of ["packages/sdk/", "packages/ai-tools/"]) {
    const u = new URL(`${dir}package.json`, root);
    if (!existsSync(u)) continue;
    const p = readJson(u);
    out.set(String(p.name), String(p.version));
  }
  return out;
}

/** Whether a caret range "^a.b.c" accepts version v, by npm's rules for 0.x and 1.x and later (no prereleases). */
function caretAccepts(range: string, v: string): boolean {
  const r = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  if (!r || !m) return false;
  const [ra, rb, rc] = r.slice(1).map(Number) as [number, number, number];
  const [va, vb, vc] = m.slice(1).map(Number) as [number, number, number];
  if (ra !== va) return false;
  if (ra === 0) {
    if (rb !== vb) return false;
    return rb === 0 ? rc === vc : vc >= rc;
  }
  return vb > rb || (vb === rb && vc >= rc);
}

test("caretAccepts follows npm's caret rules on 0.x and 1.x", () => {
  assert.equal(caretAccepts("^0.9.0", "0.9.0"), true);
  assert.equal(caretAccepts("^0.9.0", "0.9.4"), true);
  assert.equal(caretAccepts("^0.3.0", "0.9.0"), false);
  assert.equal(caretAccepts("^0.9.2", "0.9.1"), false);
  assert.equal(caretAccepts("^0.0.3", "0.0.4"), false);
  assert.equal(caretAccepts("^1.2.0", "1.9.0"), true);
  assert.equal(caretAccepts("^1.2.0", "2.0.0"), false);
  assert.equal(caretAccepts("~0.9.0", "0.9.0"), false);
});

test("every example asks for the client version this repository is at", (t) => {
  if (!existsSync(examplesDir)) {
    t.skip("no examples folder next to this package");
    return;
  }
  const versions = workspaceVersions();
  const stale: string[] = [];
  let checked = 0;
  for (const name of readdirSync(examplesDir).sort()) {
    const u = new URL(`${name}/package.json`, examplesDir);
    if (!existsSync(u)) continue;
    const deps = (readJson(u).dependencies ?? {}) as Record<string, string>;
    for (const [pkg, range] of Object.entries(deps)) {
      const current = versions.get(pkg);
      if (!current) continue;
      checked++;
      if (!caretAccepts(range, current)) stale.push(`examples/${name}: ${pkg} ${range} does not install ${current}`);
    }
  }
  assert.ok(checked > 0, "no example depends on a client package of this repository");
  assert.deepEqual(stale, [], `bump these to ^${versions.get("@capsulate/sdk")} with the release:\n${stale.join("\n")}`);
});
