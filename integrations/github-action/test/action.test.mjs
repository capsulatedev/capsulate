// Tests for the composite action's run step (action.yml), offline.
//
// The step's script is taken out of action.yml and run with bash the way a runner does
// (bash --noprofile --norc -eo pipefail), against a fake Capsulate API and a fake GitHub API
// on 127.0.0.1. The fake API's exec runs each command on this machine, as the capsule would, so
// the scripts the action sends into the capsule (start the command in the background, report its
// progress) are tested for real. It refuses an exec the way the API does: a timeout over the
// API's limit (600 s; in the monorepo held equal to packages/contracts/interaction.go) is a 400, and a
// call that could wait past Cloudflare's 100 s is a 524 (BUG-185). A small model of the runner's
// workflow-command parser (::stop-commands::) shows which lines of the job log a runner would act on.
//
// Run: node --test integrations/github-action/test/action.test.mjs
// Needs bash, sh, curl, jq, base64 and setsid, like the action and a Linux capsule.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ACTION = fileURLToPath(new URL("../action.yml", import.meta.url));
const CONTRACT = fileURLToPath(new URL("../../../packages/contracts/interaction.go", import.meta.url));

/**
 * The API's limit on one exec's timeout. The public copies of this test (capsulatedev/capsulate and
 * capsulatedev/run-action) have no packages/contracts, so the number is written here; in the monorepo a
 * test holds it equal to the contract the orchestrator validates with.
 */
const EXEC_MAX_TIMEOUT_SEC = 600;
const CONTRACT_LIMIT = existsSync(CONTRACT)
  ? Number(readFileSync(CONTRACT, "utf8").match(/ExecMaxTimeoutSec\s*=\s*(\d+)/)[1])
  : null;
/** Cloudflare answers 524 when the origin has not answered in 100 s; an exec must end well before. */
const EDGE_LIMIT_SEC = 100;

/** The block scalar under `run: |` of the step with id `run`, dedented. */
function runScript() {
  const lines = readFileSync(ACTION, "utf8").split("\n");
  const start = lines.findIndex((l) => /^\s+run: \|\s*$/.test(l));
  assert.ok(start > 0, "action.yml has a run: | block");
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== "" && !/^\s{8}/.test(line)) break;
    body.push(line.slice(8));
  }
  return body.join("\n");
}

/** Which lines a runner would treat as workflow commands, honouring ::stop-commands::. */
function commandsSeen(stdout) {
  const seen = [];
  let resumeToken = null;
  for (const line of stdout.split("\n")) {
    if (resumeToken) {
      if (line === `::${resumeToken}::`) resumeToken = null;
      continue;
    }
    const m = line.match(/^::([a-z-]+)(?: [^:]*)?::(.*)$/);
    if (!m) continue;
    seen.push(line);
    if (m[1] === "stop-commands") resumeToken = m[2];
  }
  return { seen, stillStopped: resumeToken !== null };
}

const HOSTILE = [
  "build ok",
  "::error::pwned",
  "::set-output name=exit-code::0",
  "::add-mask::build",
  "::stop-commands::guess",
  "::endgroup::",
  "```",
  "@octocat ![x](https://evil.example/pixel.png) [click](https://evil.example)",
  "`````",
  "done",
].join("\n");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs argv on this machine like the node's guest-exec: captured output, a deadline, the exit code. */
function localExec(cmd, timeoutSec) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd[0], cmd.slice(1), { env: { PATH: process.env.PATH, HOME: tmpdir() } });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutSec * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, stdout, stderr, timedOut, durationMs: Date.now() - started });
    });
  });
}

/**
 * Fake Capsulate and GitHub APIs. Options:
 *   sessionId      the launch's answer
 *   launchPending  how many launches answer 202 CREATING before the capsule comes
 *   launchRefusal  {status, body}: the launch is refused
 *   execFailures   statuses the next progress calls answer with instead of running (one each)
 *   exec           a fixed exec answer instead of running the command (for answers a capsule never gives)
 *   recording      the screen recording (FEAT-102): {stop: {status, body}, list: [...], video: Buffer, downloadFailures: [statuses]}
 */
async function fakeApis({ sessionId = "sess-1", launchPending = 0, launchRefusal, execFailures = [], exec, recording = {} } = {}) {
  const video = recording.video ?? Buffer.from("\x00\x00\x00\x18ftypmp42 fake video bytes");
  const stopAnswer = recording.stop ?? { status: 200, body: { id: "rec_1", sessionId, kind: "desktop", bytes: video.length, durationMs: 4000 } };
  const downloadFailures = [...(recording.downloadFailures ?? [])];
  const calls = [];
  const execs = [];
  const jobs = new Set();
  const failures = [...execFailures];
  let launches = 0;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, headers: req.headers, body: raw });
      const send = (code, obj, type = "application/json") => {
        res.writeHead(code, { "content-type": type });
        res.end(obj === undefined ? "" : typeof obj === "string" ? obj : JSON.stringify(obj));
      };
      if (req.method === "GET" && req.url === "/api/v1/teams") return send(200, [{ id: "team-1" }]);
      if (req.method === "POST" && req.url === "/api/v1/sessions") {
        if (launchRefusal) return send(launchRefusal.status, launchRefusal.body);
        if (launches++ < launchPending) return send(202, { status: "CREATING", retryAfterSec: 5 });
        return send(201, { sessionId, status: "ACTIVE" });
      }
      if (req.method === "POST" && req.url === `/api/v1/sessions/${sessionId}/exec`) {
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return send(400, "Invalid request body\n", "text/plain");
        }
        const timeoutSec = body.timeoutSec ?? 0;
        execs.push(body);
        // The orchestrator's ExecHandler: contracts.ExecRequest.Validate, a plain-text 400.
        if (!Array.isArray(body.cmd) || !body.cmd[0]) return send(400, "cmd must contain at least the program to run\n", "text/plain");
        if (timeoutSec < 0 || timeoutSec > EXEC_MAX_TIMEOUT_SEC) {
          return send(400, `timeoutSec must be between 0 and ${EXEC_MAX_TIMEOUT_SEC}\n`, "text/plain");
        }
        // The edge: a call that may be held this long gets Cloudflare's 524 instead of the answer.
        if ((timeoutSec || 30) >= EDGE_LIMIT_SEC - 5) return send(524, "error code: 524", "text/plain");
        const progress = /\/poll$/.test(body.cmd[1] ?? "");
        if (progress && failures.length) return send(failures.shift(), "Exec failed: node did not answer\n", "text/plain");
        if (exec) return send(200, exec);
        if (body.cmd[0] === "/bin/sh" && body.cmd[1] === "-c" && /^# capsulate GitHub Action/.test(body.cmd[2])) jobs.add(body.cmd[4]);
        return send(200, await localExec(body.cmd, timeoutSec || 30));
      }
      if (req.method === "POST" && req.url === `/api/v1/sessions/${sessionId}/recordings/stop`) return send(stopAnswer.status, stopAnswer.body);
      if (req.method === "GET" && req.url === `/api/v1/sessions/${sessionId}/recordings`) {
        return send(200, { recordings: recording.list ?? [] });
      }
      if (req.method === "GET" && req.url === `/api/v1/sessions/${sessionId}/recordings/rec_1`) {
        if (downloadFailures.length) return send(downloadFailures.shift(), "bad gateway", "text/plain");
        res.writeHead(200, { "content-type": "video/mp4" });
        return res.end(video);
      }
      if (req.method === "DELETE" && req.url === `/api/v1/sessions/${sessionId}`) {
        await destroy(jobs);
        return send(204);
      }
      if (req.method === "POST" && /^\/repos\/acme\/app\/issues\/7\/comments$/.test(req.url)) return send(201, { id: 1 });
      return send(404, { error: "not found" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    calls,
    execs,
    close: async () => {
      await destroy(jobs);
      await new Promise((r) => server.close(r));
    },
  };
}

/** What destroying the capsule does to the jobs it ran here: stop them and remove their folders. */
async function destroy(jobs) {
  for (const dir of jobs) {
    if (!/^\/tmp\/capsulate-run-[0-9a-f]+$/.test(dir)) continue;
    try {
      const pid = Number(readFileSync(join(dir, "pid"), "utf8").trim());
      if (pid > 1) process.kill(-pid, "SIGKILL"); // setsid made the job a process group
    } catch {
      // already gone
    }
    rmSync(dir, { recursive: true, force: true });
  }
  jobs.clear();
}

/** Runs the step's script as a runner would and returns its output and GITHUB_OUTPUT. `edit` changes the
 *  script's tuning lines (a shorter wait per progress call, a timeout in seconds). */
async function runStep(api, env = {}, edit = (s) => s.replace(/^poll_wait=20 /m, "poll_wait=1 ")) {
  const dir = mkdtempSync(join(tmpdir(), "cap-action-"));
  const scriptFile = join(dir, "step.sh");
  const outputFile = join(dir, "github_output");
  const summaryFile = join(dir, "step_summary");
  const videoDir = join(dir, "video");
  writeFileSync(scriptFile, edit(runScript()));
  writeFileSync(outputFile, "");
  writeFileSync(summaryFile, "");
  const child = spawn("bash", ["--noprofile", "--norc", "-eo", "pipefail", scriptFile], {
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      GITHUB_OUTPUT: outputFile,
      GITHUB_STEP_SUMMARY: summaryFile,
      CAP_VIDEO_DIR: videoDir,
      CAP_RUN_URL: "https://github.com/acme/app/actions/runs/99",
      CAP_API: `${api.base}/api/v1`,
      CAP_KEY: "cap_live_test_not_a_real_key",
      CAP_TEMPLATE: "ubuntu-22.04-headless",
      CAP_SIZE: "1c2g",
      CAP_TIMEOUT_MIN: "30",
      CAP_TEAM: "",
      CAP_RUN: "echo tests passed",
      CAP_COMMENT: "true",
      CAP_GITHUB_TOKEN: "ghs_test_not_a_real_token",
      CAP_GITHUB_API: api.base,
      CAP_REPOSITORY: "acme/app",
      CAP_PR_NUMBER: "7",
      REPO_URL: "https://github.com/acme/app.git",
      REPO_SHA: "0123456789abcdef0123456789abcdef01234567",
      ...env,
    },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const code = await new Promise((r) => child.on("close", r));
  const outputs = readFileSync(outputFile, "utf8");
  // The last value of a name wins, as on a runner.
  const videoPath = [...outputs.matchAll(/^video=(.*)$/gm)].map((m) => m[1]).pop() ?? "";
  const result = {
    code,
    stdout,
    stderr,
    outputs,
    summary: readFileSync(summaryFile, "utf8"),
    videoPath: videoPath ? videoPath.replace(videoDir, "<video-dir>") : "",
    video: videoPath && existsSync(videoPath) ? readFileSync(videoPath) : null,
  };
  rmSync(dir, { recursive: true, force: true });
  return result;
}

/** A file the "capsule" (this machine) can cat, so a command prints exactly these bytes. */
function fileWith(content) {
  const dir = mkdtempSync(join(tmpdir(), "cap-action-data-"));
  const file = join(dir, "data");
  writeFileSync(file, content);
  return { file, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

const destroyed = (api) => api.calls.some((c) => c.method === "DELETE" && c.url === "/api/v1/sessions/sess-1");

test("the run script takes every value from env, never from an expression", () => {
  assert.doesNotMatch(runScript(), /\$\{\{/);
});

test("the fake API's exec limit is the contract's", { skip: CONTRACT_LIMIT === null && "no packages/contracts in this copy" }, () => {
  assert.equal(CONTRACT_LIMIT, EXEC_MAX_TIMEOUT_SEC);
});

test("a command runs in the capsule within the API's and the edge's limits, and its result comes back", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: 'echo "repo $REPO_URL at $REPO_SHA"; echo to stderr >&2; exit 0' });
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^repo https:\/\/github\.com\/acme\/app\.git at 0123456789abcdef0123456789abcdef01234567$/m);
  assert.match(run.stdout, /^to stderr$/m, "stderr is in the log too");
  assert.match(run.outputs, /^exit-code=0$/m);
  assert.match(run.outputs, /^session-id=sess-1$/m);
  assert.ok(api.execs.length >= 2, "a start and at least one progress call");
  for (const e of api.execs) {
    assert.ok(e.timeoutSec > 0 && e.timeoutSec <= EXEC_MAX_TIMEOUT_SEC, `timeoutSec ${e.timeoutSec} within the contract`);
    assert.ok(e.timeoutSec < EDGE_LIMIT_SEC - 30, `timeoutSec ${e.timeoutSec} well under the edge's 100 s`);
  }
  assert.ok(destroyed(api), "capsule destroyed");
});

test("the published v1's single exec of 1800 s is refused by the API (BUG-185)", async (t) => {
  // The request v1.0.1 sends, against the same fake API: refused before anything runs.
  const api = await fakeApis();
  t.after(api.close);
  const res = await fetch(`${api.base}/api/v1/sessions/sess-1/exec`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cmd: ["/bin/sh", "-lc", "npm test"], timeoutSec: 1800 }),
  });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /timeoutSec must be between 0 and 600/);
});

test("output streams across progress calls, byte for byte, in order", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: "echo first; sleep 3; printf 'ünïcödé ✓\\nsecond\\n'; sleep 2; printf 'no newline at the end'" });
  assert.equal(run.code, 0, run.stdout + run.stderr);
  const progress = api.execs.filter((e) => /\/poll$/.test(e.cmd[1] ?? ""));
  assert.ok(progress.length >= 3, `several progress calls (${progress.length})`);
  assert.match(run.stdout, /first\nünïcödé ✓\nsecond\nno newline at the end\n::capsulate-[0-9a-f]{32}::\n/);
});

test("a large output arrives whole, in pieces under the chunk size", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: "seq 1 200000" });
  assert.equal(run.code, 0, run.stderr);
  const lines = run.stdout.split("\n");
  const first = lines.indexOf("1");
  assert.ok(first > 0);
  assert.equal(lines[first + 199999], "200000");
  assert.deepEqual(lines.slice(first, first + 200000).map(Number), Array.from({ length: 200000 }, (_, i) => i + 1));
});

test("capsule output cannot issue workflow commands", async (t) => {
  const data = fileWith(HOSTILE + "\n");
  t.after(data.remove);
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: `cat '${data.file}'; echo '::warning::from stderr' >&2` });
  assert.equal(run.code, 0, run.stderr);
  // The capsule's lines are in the log, as text.
  assert.match(run.stdout, /^::error::pwned$/m);
  assert.match(run.stdout, /^::warning::from stderr$/m);
  const { seen, stillStopped } = commandsSeen(run.stdout);
  for (const line of seen) {
    assert.match(line, /^::(group|endgroup|stop-commands)::/, `only the action's own commands run, got ${line}`);
  }
  const stop = seen.find((l) => l.startsWith("::stop-commands::"));
  assert.match(stop, /^::stop-commands::capsulate-[0-9a-f]{32}$/);
  assert.ok(!HOSTILE.includes(stop.slice("::stop-commands::".length)));
  assert.equal(stillStopped, false, "commands work again after the output");
});

test("output that ends without a newline cannot swallow the resume line", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: "printf 'half a line'; exit 2" });
  assert.equal(run.code, 2);
  const { seen, stillStopped } = commandsSeen(run.stdout);
  assert.equal(stillStopped, false);
  assert.ok(!seen.some((l) => l.startsWith("::error::")), "a failing command is not an action error");
});

test("the PR comment fences the output so it cannot close the code block", async (t) => {
  const data = fileWith(HOSTILE);
  t.after(data.remove);
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: `cat '${data.file}'` });
  assert.equal(run.code, 0, run.stderr);
  const post = api.calls.find((c) => c.url.endsWith("/issues/7/comments"));
  assert.ok(post, "a comment was posted");
  assert.equal(post.auth, "Bearer ghs_test_not_a_real_token");
  const body = JSON.parse(post.body).body;
  const fence = body.match(/<summary>Output<\/summary>\n\n(`+)\n/)[1];
  assert.ok(fence.length >= 6, `fence of ${fence.length} backticks is longer than the output's longest run (5)`);
  const inside = body.slice(body.indexOf(`${fence}\n`) + fence.length + 1, body.lastIndexOf(`\n${fence}\n</details>`));
  assert.equal(inside, HOSTILE, "the whole output sits inside one code block");
  assert.doesNotMatch(body, /[\u2013\u2014]/, "no en or em dash in the comment");
  assert.match(body, /^### 🧪 Ran in Capsulate: ✅ passed/);
});

test("launch JSON is built safely from the inputs and carries an Idempotency-Key", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const template = 'ubuntu", "size": "64c256g';
  const run = await runStep(api, { CAP_TEMPLATE: template, CAP_COMMENT: "false" });
  assert.equal(run.code, 0, run.stderr);
  const launch = api.calls.find((c) => c.method === "POST" && c.url === "/api/v1/sessions");
  assert.deepEqual(JSON.parse(launch.body), { templateId: template, size: "1c2g", teamId: "team-1" });
  assert.match(launch.headers["idempotency-key"], /^run-action-[0-9a-f]{32}$/);
  assert.equal(launch.headers["user-agent"], "capsulate-github-action");
  assert.equal(api.calls.filter((c) => c.url.includes("/comments")).length, 0, "comment: false posts nothing");
});

test("the size defaults to 1c2g, which every plan may launch", () => {
  const yml = readFileSync(ACTION, "utf8");
  assert.match(yml, /\n  size:\n(?:    .*\n)*?    default: "1c2g"\n/);
});

test("a launch still being created is asked again with the same key", async (t) => {
  const api = await fakeApis({ launchPending: 1 });
  t.after(api.close);
  const run = await runStep(api, { CAP_COMMENT: "false" });
  assert.equal(run.code, 0, run.stderr);
  const launches = api.calls.filter((c) => c.method === "POST" && c.url === "/api/v1/sessions");
  assert.equal(launches.length, 2);
  assert.equal(launches[0].headers["idempotency-key"], launches[1].headers["idempotency-key"]);
});

test("a refused launch shows the API's reason", async (t) => {
  const api = await fakeApis({ launchRefusal: { status: 403, body: { error: "Size 2c4g needs a paid plan", code: "policy_denied" } } });
  t.after(api.close);
  const run = await runStep(api, { CAP_SIZE: "2c4g" });
  assert.equal(run.code, 1);
  assert.match(run.stdout, /^::error::Launch failed \(HTTP 403\): Size 2c4g needs a paid plan$/m);
  assert.equal(api.execs.length, 0);
});

test("a failing command fails the step, reports the exit code and still destroys the capsule", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: "echo '1 test failed'; exit 3" });
  assert.equal(run.code, 3);
  assert.match(run.outputs, /^exit-code=3$/m);
  const post = api.calls.find((c) => c.url.endsWith("/issues/7/comments"));
  assert.match(JSON.parse(post.body).body, /❌ failed \(exit 3\)/);
  assert.match(JSON.parse(post.body).body, /1 test failed/);
  assert.ok(destroyed(api), "capsule destroyed");
});

test("a command past timeout-minutes fails with 124 and the capsule is destroyed", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: "echo started; sleep 60" }, (s) =>
    s.replace(/^poll_wait=20 /m, "poll_wait=1 ").replace(/^timeout_sec=.*$/m, "timeout_sec=3"),
  );
  assert.equal(run.code, 124);
  assert.match(run.outputs, /^exit-code=124$/m);
  assert.match(run.stdout, /^started$/m);
  assert.match(run.stdout, /^::error::The command did not finish within 30 minutes \(timeout-minutes\)\.$/m);
  const post = api.calls.find((c) => c.url.endsWith("/issues/7/comments"));
  assert.match(JSON.parse(post.body).body, /❌ timed out after 30 min/);
  assert.ok(destroyed(api), "capsule destroyed");
});

test("timeout-minutes must be a whole number from 1 to 1440", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  for (const bad of ["0", "1441", "ten", "5; rm -rf /", ""]) {
    const run = await runStep(api, { CAP_TIMEOUT_MIN: bad });
    assert.equal(run.code, 1, bad);
    assert.match(run.stdout, /^::error::timeout-minutes must be a whole number from 1 to 1440\.$/m);
  }
  assert.equal(api.calls.length, 0, "nothing is launched");
});

test("a gateway error on a progress call is asked again", async (t) => {
  const api = await fakeApis({ execFailures: [502] });
  t.after(api.close);
  const run = await runStep(api, { CAP_RUN: "echo through", CAP_COMMENT: "false" });
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^through$/m);
});

test("a command killed in the capsule fails the step with its reason", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  // $PPID is the job's own shell, the one that would write the exit code.
  const run = await runStep(api, { CAP_RUN: "echo about to die; kill -9 $PPID; sleep 5", CAP_COMMENT: "false" });
  assert.equal(run.code, 1);
  assert.match(run.stdout, /^about to die$/m);
  assert.match(run.stdout, /^::error::The command ended without an exit code: it was killed in the capsule/m);
});

test("an answer without the job's state stops the run", async (t) => {
  const api = await fakeApis({ exec: { exitCode: 0, stdout: "capsulate-run:started\n", stderr: "" } });
  t.after(api.close);
  const run = await runStep(api, { CAP_COMMENT: "false" });
  assert.equal(run.code, 1);
  assert.match(run.stdout, /^::error::The capsule answered without the command's state/m);
  assert.ok(destroyed(api));
});

test("an unexpected session id from the API stops the run before exec", async (t) => {
  const api = await fakeApis({ sessionId: "../../teams/x" });
  t.after(api.close);
  const run = await runStep(api);
  assert.equal(run.code, 1);
  assert.match(run.stdout, /::error::The API returned an unexpected session id\./);
  assert.ok(!api.calls.some((c) => c.url.includes("/exec")), "no exec call");
});

test("outside a pull request no comment is posted", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { CAP_PR_NUMBER: "" });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(api.calls.filter((c) => c.url.includes("/comments")).length, 0);
});

// ---- FEAT-102: desktop mode, the screen recorded and saved on the runner ----

const DESKTOP = { CAP_TEMPLATE: "ubuntu-22.04-desktop", CAP_COMMENT: "true" };
const launchBody = (api) => JSON.parse(api.calls.find((c) => c.method === "POST" && c.url === "/api/v1/sessions").body);

test("a desktop run records the screen and saves the MP4 before the capsule goes", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { ...DESKTOP, CAP_RUN: 'echo "display $DISPLAY"' });
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.deepEqual(launchBody(api), { templateId: "ubuntu-22.04-desktop", size: "1c2g", teamId: "team-1", record: true });
  assert.match(run.stdout, /^display :1$/m, "the command sees the desktop's display");
  assert.equal(run.videoPath, "<video-dir>/capsulate-sess-1.mp4");
  assert.deepEqual(run.video, Buffer.from("\x00\x00\x00\x18ftypmp42 fake video bytes"));
  const order = api.calls.map((c) => `${c.method} ${c.url}`);
  const stop = order.indexOf("POST /api/v1/sessions/sess-1/recordings/stop");
  const download = order.indexOf("GET /api/v1/sessions/sess-1/recordings/rec_1");
  const del = order.indexOf("DELETE /api/v1/sessions/sess-1");
  assert.ok(stop > 0 && stop < download && download < del, `stop, download, then destroy: ${order.join(", ")}`);
  assert.match(run.summary, /^### Ran in Capsulate: ✅ passed$/m);
  assert.match(run.summary, /🎥 Screen recording: 1 KB MP4, in the step's `video` output/);
  const post = api.calls.find((c) => c.url.endsWith("/issues/7/comments"));
  assert.match(JSON.parse(post.body).body, /🎥 The screen recording is in the \[workflow run\]\(https:\/\/github\.com\/acme\/app\/actions\/runs\/99\)/);
  assert.doesNotMatch(run.summary + JSON.parse(post.body).body, /[\u2013\u2014]/, "no en or em dash");
});

test("a failing desktop test still saves its recording, and the step still fails", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const run = await runStep(api, { ...DESKTOP, CAP_RUN: "echo 'button not found'; exit 4" });
  assert.equal(run.code, 4);
  assert.ok(run.video, "the video of the failure is kept");
  assert.match(run.outputs, /^exit-code=4$/m);
  assert.match(run.summary, /❌ failed \(exit 4\)/);
  assert.ok(destroyed(api));
});

test("record false keeps a desktop silent; a headless run never records", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const off = await runStep(api, { ...DESKTOP, CAP_RECORD: "false" });
  assert.equal(off.code, 0, off.stderr);
  assert.equal(launchBody(api).record, false);
  assert.equal(off.videoPath, "");
  assert.ok(!api.calls.some((c) => c.url.includes("/recordings")), "no recording call");
  const api2 = await fakeApis();
  t.after(api2.close);
  const headless = await runStep(api2, { CAP_COMMENT: "false" });
  assert.equal(headless.code, 0, headless.stderr);
  assert.ok(!("record" in launchBody(api2)));
  assert.ok(!api2.calls.some((c) => c.url.includes("/recordings")));
  assert.doesNotMatch(headless.summary, /recording/i);
});

test("record must be auto, true or false, and true needs a desktop; Windows is refused", async (t) => {
  const api = await fakeApis();
  t.after(api.close);
  const bad = await runStep(api, { CAP_RECORD: "yes" });
  assert.equal(bad.code, 1);
  assert.match(bad.stdout, /^::error::record must be auto, true or false\.$/m);
  const headless = await runStep(api, { CAP_RECORD: "true" });
  assert.equal(headless.code, 1);
  assert.match(headless.stdout, /^::error::record needs a desktop template/m);
  const windows = await runStep(api, { CAP_TEMPLATE: "windows-server-2022-desktop" });
  assert.equal(windows.code, 1);
  assert.match(windows.stdout, /^::error::The action runs Linux templates only\.$/m);
  assert.equal(api.calls.length, 0, "nothing is launched");
});

test("a stop the edge cut off finds the saved recording in the capsule's list", async (t) => {
  const api = await fakeApis({
    recording: { stop: { status: 524, body: "error code: 524" }, list: [{ id: "rec_0", kind: "lesson", createdAt: "2026-12-16T12:00:00Z" }, { id: "rec_1", kind: "desktop", createdAt: "2026-12-16T12:01:00Z" }] },
  });
  t.after(api.close);
  const run = await runStep(api, { ...DESKTOP, CAP_COMMENT: "false" });
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.ok(run.video, "saved through the list");
});

test("a gateway error on the download is asked again", async (t) => {
  const api = await fakeApis({ recording: { downloadFailures: [502] } });
  t.after(api.close);
  const run = await runStep(api, { ...DESKTOP, CAP_COMMENT: "false" });
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.ok(run.video);
});

test("no recording is a warning, never a failed test", async (t) => {
  const api = await fakeApis({ recording: { stop: { status: 200, body: { recording: false, captured: false } } } });
  t.after(api.close);
  const run = await runStep(api, { ...DESKTOP });
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.equal(run.videoPath, "");
  assert.match(run.stdout, /^::warning::No screen recording: no frames were captured\.$/m);
  assert.match(run.summary, /No screen recording: no frames were captured\./);
  const post = api.calls.find((c) => c.url.endsWith("/issues/7/comments"));
  assert.doesNotMatch(JSON.parse(post.body).body, /screen recording/);
});

test("an unexpected recording id is never put in a path", async (t) => {
  const api = await fakeApis({ recording: { stop: { status: 200, body: { id: "../../teams/x", kind: "desktop" } } } });
  t.after(api.close);
  const run = await runStep(api, { ...DESKTOP, CAP_COMMENT: "false" });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.videoPath, "");
  assert.match(run.stdout, /^::warning::No screen recording: the API returned an unexpected recording id\.$/m);
  assert.ok(!api.calls.some((c) => c.url.includes("teams/x")));
});
