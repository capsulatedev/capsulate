// SEC-41: `cap login` stores credentials in ~/.capsulate/config.json. The file must never be
// readable by others (not even for a moment under umask 022, not when an older file was 0644), and
// passwords, refresh tokens and API keys go only to https:// (or loopback http://).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveConfig, loadConfig, configPath } from "./config.js";
import { checkCredentialUrl, passwordGrant, refreshGrant, verifyApiKey } from "./auth.js";

const posix = process.platform !== "win32";
let root: string;
let oldUmask: number;

before(() => {
  root = mkdtempSync(join(tmpdir(), "cap-cli-config-"));
  oldUmask = process.umask(0o022);
});

after(() => {
  process.umask(oldUmask);
  delete process.env.CAPSULATE_CONFIG_DIR;
  rmSync(root, { recursive: true, force: true });
});

const mode = (p: string) => statSync(p).mode & 0o777;

test("a fresh config file is 0600 and its new folder 0700 under umask 022", { skip: !posix }, () => {
  const dir = join(root, "fresh", ".capsulate");
  process.env.CAPSULATE_CONFIG_DIR = dir;
  saveConfig({ apiKey: "cap_live_test", baseUrl: "https://api.capsulate.dev" });
  assert.equal(mode(configPath()), 0o600);
  assert.equal(mode(dir), 0o700);
  assert.equal(loadConfig().apiKey, "cap_live_test");
});

test("an older 0644 config file becomes 0600 and no temporary file is left", { skip: !posix }, () => {
  const dir = join(root, "old");
  mkdirSync(dir, { mode: 0o755 });
  process.env.CAPSULATE_CONFIG_DIR = dir;
  writeFileSync(join(dir, "config.json"), "{}\n", { mode: 0o644 });
  assert.equal(mode(configPath()), 0o644);
  saveConfig({ token: "t", refreshToken: "r" });
  assert.equal(mode(configPath()), 0o600);
  assert.deepEqual(readdirSync(dir), ["config.json"]);
  assert.deepEqual(JSON.parse(readFileSync(configPath(), "utf-8")), { token: "t", refreshToken: "r" });
  // A folder named by CAPSULATE_CONFIG_DIR keeps its own mode.
  assert.equal(mode(dir), 0o755);
});

test("credential URLs must be https, except loopback or the explicit opt-in", () => {
  delete process.env.CAPSULATE_ALLOW_INSECURE_BASE_URL;
  assert.doesNotThrow(() => checkCredentialUrl("https://api.capsulate.dev/api/v1/auth/token"));
  assert.doesNotThrow(() => checkCredentialUrl("http://localhost:8080/api/v1/auth/token"));
  assert.doesNotThrow(() => checkCredentialUrl("http://127.0.0.1:9/api/v1/auth/token"));
  assert.doesNotThrow(() => checkCredentialUrl("http://[::1]/api/v1/auth/token"));
  assert.throws(() => checkCredentialUrl("http://api.example.com/api/v1/auth/token"), /plain http to api\.example\.com/);
  assert.throws(() => checkCredentialUrl("http://localhost.example.com/x"), /plain http/);
  assert.throws(() => checkCredentialUrl("ftp://api.example.com/x"), /scheme must be https/);
  process.env.CAPSULATE_ALLOW_INSECURE_BASE_URL = "1";
  try {
    assert.doesNotThrow(() => checkCredentialUrl("http://api.example.com/api/v1/auth/token"));
  } finally {
    delete process.env.CAPSULATE_ALLOW_INSECURE_BASE_URL;
  }
});

test("a password, refresh token or API key is never sent to an http:// remote host", async () => {
  delete process.env.CAPSULATE_ALLOW_INSECURE_BASE_URL;
  const realFetch = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = (async () => {
    sent++;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    await assert.rejects(passwordGrant("http://api.example.com", "a@example.com", "pw"), /plain http/);
    await assert.rejects(refreshGrant("http://api.example.com", "refresh"), /plain http/);
    const check = await verifyApiKey("http://api.example.com", "cap_live_test");
    assert.equal(check.ok, false);
    assert.match((check as { message: string }).message, /plain http/);
    assert.equal(sent, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});
