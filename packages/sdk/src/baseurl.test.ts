// SEC-41: the SDK sends the API key only to an https:// origin. Plain http:// is accepted on a
// loopback host (local development and the offline tests) or when the caller opts in. Over a fake
// fetch: nothing leaves the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate, checkBaseUrl, isLoopbackHost } from "./index.js";

const okFetch = (async () =>
  new Response("{}", { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;

function client(baseUrl: string, extra: Record<string, unknown> = {}) {
  return new Capsulate({ apiKey: "cap_live_test", baseUrl, fetch: okFetch, teamId: "team-1", ...extra });
}

function withEnv<T>(name: string, value: string | undefined, fn: () => T): T {
  const before = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

test("an http:// base URL on a remote host is refused before anything is sent", () => {
  withEnv("CAPSULATE_ALLOW_INSECURE_BASE_URL", undefined, () => {
    let sent = 0;
    const counting = (async () => {
      sent++;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    assert.throws(
      () => new Capsulate({ apiKey: "cap_live_test", baseUrl: "http://api.example.com", fetch: counting }),
      /Refusing to send Capsulate credentials over plain http to api\.example\.com/,
    );
    assert.equal(sent, 0);
  });
});

test("https:// and loopback http:// base URLs work", () => {
  withEnv("CAPSULATE_ALLOW_INSECURE_BASE_URL", undefined, () => {
    for (const url of [
      "https://api.capsulate.dev",
      "https://api.example.test/",
      "http://localhost:8080",
      "http://LOCALHOST",
      "http://127.0.0.1:9",
      "http://127.10.20.30:3000",
      "http://[::1]:8080",
    ]) {
      assert.doesNotThrow(() => client(url), url);
    }
  });
});

test("hosts that only look like loopback are refused over http://", () => {
  withEnv("CAPSULATE_ALLOW_INSECURE_BASE_URL", undefined, () => {
    for (const url of [
      "http://localhost.example.com",
      "http://127.0.0.1.example.com",
      "http://10.0.0.5:8080",
      "http://192.168.1.10",
      "http://[::ffff:8.8.8.8]",
    ]) {
      assert.throws(() => client(url), /plain http/, url);
    }
  });
});

test("other schemes and malformed URLs are refused", () => {
  withEnv("CAPSULATE_ALLOW_INSECURE_BASE_URL", "1", () => {
    assert.throws(() => client("ftp://api.example.com"), /scheme must be https/);
    assert.throws(() => client("file:///etc/passwd"), /scheme must be https/);
    assert.throws(() => client("api.capsulate.dev"), /Invalid Capsulate base URL/);
  });
});

test("the opt-in allows http:// on a remote host", () => {
  withEnv("CAPSULATE_ALLOW_INSECURE_BASE_URL", undefined, () => {
    assert.doesNotThrow(() => client("http://api.example.com", { allowInsecureBaseUrl: true }));
  });
  withEnv("CAPSULATE_ALLOW_INSECURE_BASE_URL", "1", () => {
    assert.doesNotThrow(() => client("http://api.example.com"));
  });
  // Only the exact value 1 opts in.
  withEnv("CAPSULATE_ALLOW_INSECURE_BASE_URL", "true", () => {
    assert.throws(() => client("http://api.example.com"), /plain http/);
  });
});

test("the base URL from CAPSULATE_BASE_URL is checked too", () => {
  withEnv("CAPSULATE_ALLOW_INSECURE_BASE_URL", undefined, () =>
    withEnv("CAPSULATE_BASE_URL", "http://api.example.com", () => {
      assert.throws(() => new Capsulate({ apiKey: "cap_live_test", fetch: okFetch }), /plain http/);
    }),
  );
});

test("checkBaseUrl and isLoopbackHost are exported for other clients", () => {
  assert.equal(isLoopbackHost("localhost"), true);
  assert.equal(isLoopbackHost("[::1]"), true);
  assert.equal(isLoopbackHost("example.com"), false);
  assert.doesNotThrow(() => checkBaseUrl("https://api.capsulate.dev"));
  assert.throws(() => checkBaseUrl("http://api.capsulate.dev"), /plain http/);
});
