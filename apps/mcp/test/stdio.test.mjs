// Stdio smoke test for the built MCP server (run `npm run build` first).
//
// It guards the server's public surface across dependency upgrades, above all
// @modelcontextprotocol/sdk: the handshake still works, every tool is still
// listed with an object input schema, and bad input comes back as a tool error
// instead of crashing the server. No network: the base URL points at the
// discard port and no tool call reaches the API.
//
// Kept outside src/ so it is not compiled into dist/ and not published.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/** Starts the server over stdio and returns a tiny JSON-RPC client. */
function startServer(env = {}) {
  const child = spawn(process.execPath, [SERVER], {
    env: {
      PATH: process.env.PATH,
      CAPSULATE_BASE_URL: "http://127.0.0.1:9",
      ...env,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let stderr = "";
  let nextId = 0;
  const pending = new Map();
  child.stderr.on("data", (d) => (stderr += d));
  child.stdout.on("data", (d) => {
    buffer += d;
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id != null && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => reject(new Error(`${method} timed out; stderr: ${stderr}`)), 10_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      send({ id, method, params });
    });
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, call, send, exited, stderr: () => stderr };
}

async function initialized(env) {
  const server = startServer({ CAPSULATE_API_KEY: "cap_live_test_not_a_real_key", ...env });
  const init = await server.call("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "stdio-test", version: "0" },
  });
  server.send({ method: "notifications/initialized" });
  return { server, init };
}

test("handshake: server info, protocol version and tool capability", async (t) => {
  const { server, init } = await initialized();
  t.after(() => server.child.kill());
  assert.equal(init.error, undefined);
  assert.equal(init.result.serverInfo.name, "capsulate");
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.ok(init.result.capabilities.tools, "tools capability advertised");
  assert.ok(init.result.instructions.length > 1000, "server instructions are sent");
});

test("tools/list: every tool is listed once with an object input schema", async (t) => {
  const { server } = await initialized();
  t.after(() => server.child.kill());
  const res = await server.call("tools/list", {});
  assert.equal(res.error, undefined);
  const tools = res.result.tools;
  assert.ok(tools.length >= 50, `expected at least 50 tools, got ${tools.length}`);
  const names = tools.map((tool) => tool.name);
  assert.equal(new Set(names).size, names.length, "tool names are unique");
  for (const tool of tools) {
    assert.match(tool.name, /^capsulate_[a-z_]+$/);
    assert.ok(tool.description && tool.description.length > 10, `${tool.name} has a description`);
    assert.equal(tool.inputSchema?.type, "object", `${tool.name} has an object input schema`);
  }
  for (const core of [
    "capsulate_launch",
    "capsulate_exec",
    "capsulate_screenshot",
    "capsulate_run_actions",
    "capsulate_skills",
    "capsulate_destroy",
    "capsulate_result",
  ]) {
    assert.ok(names.includes(core), `${core} is listed`);
  }
  const launch = tools.find((tool) => tool.name === "capsulate_launch");
  assert.equal(launch.inputSchema.properties.template.type, "string");
});

test("tools/call with invalid arguments is a tool error and the server keeps serving", async (t) => {
  const { server } = await initialized();
  t.after(() => server.child.kill());
  const bad = await server.call("tools/call", { name: "capsulate_exec", arguments: { sessionId: 42 } });
  assert.equal(bad.result?.isError, true, "validation failure is reported as a tool error");
  const again = await server.call("tools/list", {});
  assert.ok(again.result.tools.length >= 50, "server still answers after a bad call");
});

test("without an API key the server exits with a clear message", async () => {
  const server = startServer({});
  const code = await server.exited;
  assert.equal(code, 1);
  assert.match(server.stderr(), /CAPSULATE_API_KEY is not set/);
});
