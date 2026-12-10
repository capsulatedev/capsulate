// SEC-151: `cap --json capsule create` and `cap capsule get` printed the capsule's SSH private key and desktop
// password, and --json output is what CI jobs and agents keep in their logs. The built CLI runs against a fake API on
// localhost that answers capsule records with their login, as the API does for a launch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HIDDEN_LOGIN } from "./output.js";

const CLI = fileURLToPath(new URL("./index.js", import.meta.url));
const KEY = "-----BEGIN OPENSSH PRIVATE KEY-----\nnot-a-real-key-sec151\n-----END OPENSSH PRIVATE KEY-----";
const CERT = "ssh-ed25519-cert-v01@openssh.com not-a-real-cert-sec151";
const PASSWORD = "not-a-real-password-sec151";
const SECRETS = [KEY, "not-a-real-key-sec151", CERT, PASSWORD];

const record = {
  sessionId: "sess-sec151",
  status: "ACTIVE",
  templateId: "ubuntu-22.04-desktop",
  size: "2c4g",
  region: "fi",
  ephemeralUsername: "capsule",
  ephemeralSshKey: KEY,
  ephemeralSshCert: CERT,
  ephemeralPassword: PASSWORD,
  connectionPortSsh: 33002,
};

async function fakeApi(): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/api/v1/sessions/sess-sec151") return send(200, record);
    if (req.method === "GET" && req.url === "/api/v1/teams/team-1/sessions/history") return send(200, [record]);
    if (req.method === "POST" && req.url === "/api/v1/sessions") return send(201, record);
    send(404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

function cap(baseUrl: string, home: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, "--api-key", "cap_live_test_not_a_real_key", "--base-url", baseUrl, "--team", "team-1", ...args],
      { env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CAPSULATE_NO_UPDATE_CHECK: "1" }, timeout: 20_000 },
      (err, stdout, stderr) => resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr }),
    );
  });
}

async function withApi(t: { after: (fn: () => void) => void }) {
  const api = await fakeApi();
  const home = mkdtempSync(join(tmpdir(), "cap-sec151-"));
  t.after(() => {
    api.server.close();
    rmSync(home, { recursive: true, force: true });
  });
  return (args: string[]) => cap(api.baseUrl, home, args);
}

function assertHidden(name: string, r: { code: number; stdout: string; stderr: string }) {
  assert.equal(r.code, 0, `${name}: ${r.stderr}`);
  for (const s of SECRETS) assert.ok(!(r.stdout + r.stderr).includes(s), `${name} printed a secret: ${r.stdout}`);
}

test("--json launch, get and history hide the capsule's login", async (t) => {
  const run = await withApi(t);
  for (const args of [
    ["--json", "capsule", "create", "-t", "ubuntu-22.04-desktop"],
    ["--json", "launch", "-t", "ubuntu-22.04-desktop"],
    ["--json", "capsule", "get", "sess-sec151"],
    ["--json", "capsule", "history"],
  ]) {
    const r = await run(args);
    assertHidden(args.join(" "), r);
    const body = JSON.parse(r.stdout);
    const c = Array.isArray(body) ? body[0] : body;
    assert.equal(c.sessionId, "sess-sec151");
    assert.equal(c.connectionPortSsh, 33002, "the rest of the capsule is still there");
    assert.equal(c.ephemeralSshKey, HIDDEN_LOGIN);
    assert.equal(c.ephemeralSshCert, HIDDEN_LOGIN);
    assert.equal(c.ephemeralPassword, HIDDEN_LOGIN);
  }
});

test("`cap capsule get` without --json hides it too", async (t) => {
  const run = await withApi(t);
  const r = await run(["capsule", "get", "sess-sec151"]);
  assertHidden("capsule get", r);
  assert.match(r.stdout, /--show-secrets/);
});

test("--show-secrets prints the login for the run that asks", async (t) => {
  const run = await withApi(t);
  const r = await run(["--json", "--show-secrets", "capsule", "get", "sess-sec151"]);
  assert.equal(r.code, 0, r.stderr);
  const c = JSON.parse(r.stdout);
  assert.equal(c.ephemeralSshKey, KEY);
  assert.equal(c.ephemeralSshCert, CERT);
  assert.equal(c.ephemeralPassword, PASSWORD);
});
