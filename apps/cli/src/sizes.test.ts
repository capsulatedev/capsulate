// BUG-128 (first design partner, 2026-12-11): `cap checkpoint` printed "captured (0 B)" right after a capture, so he
// doubted it had worked. The API sends a snapshot's and a template's size as `bytes`; the CLI read `sizeBytes`, which
// the API never sent. The built CLI runs against a fake API on localhost that answers as the API does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./index.js", import.meta.url));

// Fields as the orchestrator's contracts.Snapshot and contracts.Template marshal them.
const snapshot = { id: "snap-128", sessionId: "sess-128", teamId: "team-1", name: "before", golden: "ubuntu-22.04-desktop", bytes: 524288000, status: "ready", createdAt: "2026-12-11T06:00:00Z" };
const template = { id: "tpl-128", teamId: "team-1", name: "retake-env", bytes: 1073741824, home: "local", createdAt: "2026-12-11T06:00:00Z" };

async function fakeApi(): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    req.resume();
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/api/v1/sessions/sess-128/snapshot") return send(201, snapshot);
      if (req.method === "GET" && req.url === "/api/v1/sessions/sess-128/snapshots") return send(200, { snapshots: [snapshot] });
      if (req.method === "GET" && req.url === "/api/v1/teams/team-1/templates") return send(200, [template]);
      send(404, { error: "not found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function withApi(t: { after: (fn: () => void) => void }) {
  const api = await fakeApi();
  const home = mkdtempSync(join(tmpdir(), "cap-bug128-"));
  t.after(() => {
    api.server.close();
    rmSync(home, { recursive: true, force: true });
  });
  return (args: string[]) =>
    new Promise<{ code: number; out: string }>((resolve) => {
      execFile(
        process.execPath,
        [CLI, "--api-key", "cap_live_test_not_a_real_key", "--base-url", api.baseUrl, "--team", "team-1", ...args],
        { env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CAPSULATE_NO_UPDATE_CHECK: "1", NO_COLOR: "1" }, timeout: 20_000 },
        (err, stdout, stderr) => resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }),
      );
    });
}

test("a checkpoint and a snapshot show the size the API sends", async (t) => {
  const run = await withApi(t);
  for (const args of [
    ["checkpoint", "sess-128"],
    ["checkpoint", "list", "sess-128"],
    ["snapshot", "create", "sess-128"],
    ["snapshot", "list", "sess-128"],
  ]) {
    const r = await run(args);
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.out}`);
    assert.match(r.out, /500 MB/, `${args.join(" ")}: ${r.out}`);
    assert.doesNotMatch(r.out, /\b0 B\b/, `${args.join(" ")}: ${r.out}`);
  }
});

test("cap templates shows each template's size", async (t) => {
  const run = await withApi(t);
  const r = await run(["templates"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /retake-env/);
  assert.match(r.out, /1\.0 GB/);
});

test("--json keeps the API's bytes, and the old sizeBytes name carries the same number", async (t) => {
  const run = await withApi(t);
  const r = await run(["--json", "checkpoint", "sess-128"]);
  assert.equal(r.code, 0, r.out);
  const body = JSON.parse(r.out);
  assert.equal(body.bytes, 524288000);
  assert.equal(body.sizeBytes, 524288000);
});
