// BUG-131 (live check of 0.8.2, 2026-12-11): through api.capsulate.dev a 200 s exec got Cloudflare's 524 at 126 s
// while the command ran on, so `cap exec --timeout 300` could not work through the public API. A command with a timeout
// over 90 s now runs as a background job in the capsule, and every call the client makes stays under about 75 s.
//
// The first tests run the real start and poll scripts through /bin/sh on this machine, as the capsule's exec does
// (a child process whose answer comes when its output pipes close, like qemu-ga's guest-exec).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Capsulate, CapsulateError } from "./index.js";
import {
  EXEC_SINGLE_CALL_MAX_SEC,
  JOB_DIR_PREFIX,
  execInBackground,
  looksWindows,
  readAnswer,
  runsInBackground,
  startArgv,
} from "./longexec.js";
import { Http } from "./http.js";

const shell = process.platform !== "win32" && existsSync("/bin/sh");
const skip = shell ? false : "needs /bin/sh (the capsule's shell)";

type Call = { cmd: string[]; stdin?: string; cwd?: string; timeoutSec?: number; ms: number };

/** A capsule on this machine: runs each exec's argv and answers when the process ends and its pipes close. */
function localCapsule() {
  const calls: Call[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body)) as { cmd: string[]; stdin?: string; cwd?: string; timeoutSec?: number };
    const t0 = Date.now();
    const answer = await new Promise<Record<string, unknown>>((resolve) => {
      const p = spawn(body.cmd[0]!, body.cmd.slice(1), { cwd: body.cwd, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      p.stdout.on("data", (d) => (stdout += d));
      p.stderr.on("data", (d) => (stderr += d));
      const limit = setTimeout(() => resolve({ stdout: "", stderr: "", exitCode: -1, timedOut: true }), (body.timeoutSec ?? 30) * 1000);
      p.on("close", (code) => {
        clearTimeout(limit);
        resolve({ stdout, stderr, exitCode: code ?? -1, timedOut: false });
      });
      // A command that never reads its stdin (the job's start script puts the job in the background and
      // exits at once) can close the pipe before this write lands; the EPIPE that follows is not what any
      // test here checks, and a real capsule answers the exec the same way.
      p.stdin.on("error", () => {});
      p.stdin.end(body.stdin ?? "");
    });
    calls.push({ ...body, ms: Date.now() - t0 });
    return new Response(JSON.stringify({ ...answer, durationMs: Date.now() - t0 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const http = new Http({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl });
  return { cap, http, calls };
}

const jobDirOf = (calls: Call[]) => calls[0]!.cmd[4]!;

test("cap exec --timeout 300 runs as a job and answers like one call, each call well under the edge's 2 minutes", { skip }, async () => {
  const { cap, calls } = localCapsule();
  const r = await cap.capsules.exec("sess-1", ["/bin/sh", "-c", "echo out; echo err >&2; sleep 2; echo done; exit 3"], { timeoutSec: 300 });
  assert.equal(r.stdout, "out\ndone\n");
  assert.equal(r.stderr, "err\n");
  assert.equal(r.exitCode, 3);
  assert.equal(r.timedOut, undefined);
  assert.ok(typeof r.durationMs === "number" && r.durationMs >= 2000);

  const dir = jobDirOf(calls);
  assert.ok(dir.startsWith(JOB_DIR_PREFIX), dir);
  assert.equal(calls[0]!.timeoutSec, 30, "the start");
  assert.ok(calls[0]!.ms < 1500, `the start answered at once, not when the command ended (${calls[0]!.ms} ms)`);
  assert.match(calls[0]!.cmd[2]!, /^# capsulate, long command in the background: \/bin\/sh -c echo out;/);
  const polls = calls.slice(1, -1);
  assert.ok(polls.length >= 1);
  for (const p of polls) {
    assert.deepEqual(p.cmd.slice(0, 2), ["/bin/sh", `${dir}/poll`]);
    assert.ok(p.timeoutSec! <= 75, `a poll asks for ${p.timeoutSec} s`);
  }
  assert.deepEqual(calls.at(-1)!.cmd, ["rm", "-rf", dir], "the files are removed");
  assert.equal(existsSync(dir), false);
});

test("stdin and the working directory reach the command", { skip }, async () => {
  const { cap } = localCapsule();
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "cap-longexec-")));
  try {
    const r = await cap.capsules.exec("sess-1", ["/bin/sh", "-c", "pwd; cat"], { timeoutSec: 120, cwd, stdin: "hello\nworld" });
    assert.equal(r.stdout, `${cwd}\nhello\nworld`);
    assert.equal(r.exitCode, 0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("without stdin the command reads an empty one, and run goes through the job too", { skip }, async () => {
  const { cap, calls } = localCapsule();
  const r = await cap.capsules.run("sess-1", "wc -c", { timeoutSec: 600 });
  assert.equal(r.stdout.trim(), "0");
  assert.equal(calls[0]!.stdin, undefined);
  assert.equal(calls[0]!.cmd[5], "0", "the starter is told there is no stdin");
});

test("a command that is not there answers 127, as one call does", { skip }, async () => {
  const { cap } = localCapsule();
  const r = await cap.capsules.exec("sess-1", ["capsulate-no-such-program"], { timeoutSec: 200 });
  assert.equal(r.exitCode, 127);
  assert.match(r.stderr, /not found/);
});

test("past its timeout it answers timedOut with the output so far, and the command runs on", { skip }, async () => {
  const { http, calls } = localCapsule();
  const cmd = ["/bin/sh", "-c", "echo started; echo warn >&2; sleep 30; echo never"];
  const r = await execInBackground(http, "sess-1", cmd, { timeoutSec: 3 }, () => assert.fail("no single call"), { pollWaitMaxSec: 1 });
  const dir = r.outputDir as string;
  try {
    assert.equal(r.timedOut, true);
    assert.equal(r.exitCode, -1);
    assert.equal(r.stdout, "started\n");
    assert.equal(r.stderr, "warn\n");
    assert.equal(dir, jobDirOf(calls));
    assert.ok(existsSync(`${dir}/out`), "the output goes on into the folder");
    const pid = Number(readFileSync(`${dir}/pid`, "utf8"));
    assert.doesNotThrow(() => process.kill(pid, 0), "the command still runs");
    assert.deepEqual(calls.at(-1)!.cmd.slice(-1), ["1"], "the last wait was the final one");
    process.kill(-pid, "SIGKILL");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a job whose shell was killed answers -1 and says so instead of waiting out its timeout", { skip }, async () => {
  const { cap } = localCapsule();
  const t0 = Date.now();
  const r = await cap.capsules.exec("sess-1", ["/bin/sh", "-c", "echo before; kill -9 $PPID"], { timeoutSec: 300 });
  assert.ok(Date.now() - t0 < 10_000);
  assert.equal(r.exitCode, -1);
  assert.equal(r.stdout, "before\n");
  assert.match(r.stderr, /ended without an exit code \(it was killed\)\n$/);
});

// The rest answer with a scripted API.
type Step = { status?: number; body: unknown };
function scripted(steps: Step[]) {
  const sent: Array<{ cmd: string[]; timeoutSec?: number; stdin?: string }> = [];
  const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
    sent.push(JSON.parse(String(init!.body)));
    const s = steps.shift();
    if (!s) throw new Error("no more answers scripted");
    const text = typeof s.body === "string" ? s.body : JSON.stringify(s.body);
    return new Response(text, { status: s.status ?? 200 });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  return { cap, sent };
}
const said = (stdout: string, extra: Record<string, unknown> = {}) => ({ body: { stdout, stderr: "", exitCode: 0, ...extra } });
const done = { stdout: "ok\n", stderr: "", exitCode: 0, durationMs: 1 };

test("which commands become jobs: Linux ones past 90 s that the API accepts", () => {
  assert.equal(EXEC_SINGLE_CALL_MAX_SEC, 90);
  assert.equal(runsInBackground(["sleep", "1"], 90), false);
  assert.equal(runsInBackground(["sleep", "1"], 91), true);
  assert.equal(runsInBackground(["sleep", "1"], 600), true);
  assert.equal(runsInBackground(["sleep", "1"], 601), false, "the API refuses it, as before");
  assert.equal(runsInBackground(["sleep", "1"], 120.5), false, "the API refuses it, as before");
  assert.equal(runsInBackground(["sleep", "1"]), false);
  for (const w of [["powershell.exe", "-Command", "x"], ["pwsh"], ["cmd.exe", "/c", "dir"], ["C:\\tools\\a.exe"], ["setup.bat"], ["x.ps1"], ["c:/bin/x"]]) {
    assert.equal(looksWindows(w), true, w[0]);
    assert.equal(runsInBackground(w, 300), false, w[0]);
  }
  for (const l of [["python3", "train.py"], ["/usr/bin/env"], ["sh", "-c", "x"], ["./cmd-runner"]]) assert.equal(looksWindows(l), false, l[0]);
});

test("a Windows program with a long timeout keeps the single call", async () => {
  const { cap, sent } = scripted([{ body: done }]);
  await cap.capsules.run("sess-1", "Start-Sleep 100", { lang: "powershell", timeoutSec: 110 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.cmd[0], "powershell.exe");
  assert.equal(sent[0]!.timeoutSec, 110);
});

test("a capsule that answers the start without starting (Windows PowerShell route) gets the single call", async () => {
  const { cap, sent } = scripted([said("The term '/bin/sh' is not recognized", { exitCode: 1 }), { body: done }]);
  const r = await cap.capsules.exec("sess-1", ["node", "build.js"], { timeoutSec: 300 });
  assert.deepEqual(r, done);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1]!.cmd, ["node", "build.js"]);
  assert.equal(sent[1]!.timeoutSec, 300);
});

test("a start the API could not run, on a capsule without /bin/sh, gets the single call", async () => {
  const { cap, sent } = scripted([
    { status: 502, body: "Exec failed: guest-exec: Failed to execute child process" },
    { status: 502, body: "Exec failed: guest-exec: Failed to execute child process" },
    { body: done },
  ]);
  assert.deepEqual(await cap.capsules.exec("sess-1", ["node", "build.js"], { timeoutSec: 300 }), done);
  assert.match(sent[1]!.cmd[2]!, /if \[ -d "\$1" \]/, "it asked whether the job began");
  assert.deepEqual(sent[2]!.cmd, ["node", "build.js"]);
});

test("a start whose answer was lost but whose job began is waited for, never run twice", async () => {
  const { cap, sent } = scripted([
    { status: 502, body: "Exec failed: no answer from the node" },
    said("capsulate-exec:started\n"),
    said("capsulate-exec:done:0\nok\n"),
    said(""),
  ]);
  const r = await cap.capsules.exec("sess-1", ["make"], { timeoutSec: 300 });
  assert.equal(r.stdout, "ok\n");
  assert.equal(r.exitCode, 0);
  assert.equal(sent.filter((s) => s.cmd[0] === "make").length, 0, "the command was never sent on its own");
});

test("a start that failed on a Linux capsule is the error, and the command is not run another way", async () => {
  const { cap, sent } = scripted([
    { status: 502, body: "Exec failed: guest agent not ready" },
    said("capsulate-exec:absent\n"),
  ]);
  await assert.rejects(cap.capsules.exec("sess-1", ["make"], { timeoutSec: 300 }), (e: unknown) =>
    e instanceof CapsulateError && e.status === 502 && e.message === "Exec failed: guest agent not ready",
  );
  assert.equal(sent.length, 2);
});

test("a wait cut by the edge or the network is asked again", async () => {
  const { cap, sent } = scripted([
    said("capsulate-exec:started\n"),
    { status: 524, body: "error code: 524" },
    said("capsulate-exec:running\n"),
    said("capsulate-exec:done:2\nlast\n", { stderr: "bad\n" }),
    said(""),
  ]);
  const r = await cap.capsules.exec("sess-1", ["make"], { timeoutSec: 300 });
  assert.equal(r.exitCode, 2);
  assert.equal(r.stdout, "last\n");
  assert.equal(r.stderr, "bad\n");
  assert.equal(sent.length, 5);
});

test("a job whose folder is gone is an error that says so", async () => {
  const { cap } = scripted([said("capsulate-exec:started\n"), said("", { stderr: "/bin/sh: 0: cannot open /tmp/x/poll", exitCode: 2 })]);
  await assert.rejects(cap.capsules.exec("sess-1", ["make"], { timeoutSec: 300 }), /folder \/tmp\/capsulate-exec-\w+ is gone from the capsule/);
});

test("the header is read only from the first line, so a command's own output cannot fake it", () => {
  assert.deepEqual(readAnswer({ stdout: "capsulate-exec:done:0\ncapsulate-exec:running\n", stderr: "" }), {
    state: "done",
    code: 0,
    stdout: "capsulate-exec:running\n",
    stderr: "",
  });
  assert.equal(readAnswer({ stdout: "hello\ncapsulate-exec:done:0\n", stderr: "" }).state, "other");
  assert.equal(readAnswer({ stdout: "capsulate-exec:done:-1\n", stderr: "" }).code, -1);
});

test("the start's first line names the command on one line, whatever it holds", () => {
  const argv = startArgv("/tmp/capsulate-exec-x", ["sh", "-c", "a\nb\r\nc"], false);
  assert.equal(argv[2]!.split("\n")[0], "# capsulate, long command in the background: sh -c a b c");
  assert.deepEqual(argv.slice(3), ["sh", "/tmp/capsulate-exec-x", "0", "sh", "-c", "a\nb\r\nc"]);
});

// BUG-135 (0.8.2 round 2 live check, 2026-12-11): during a deploy that swapped the hub's containers, a wait got
// Traefik's plain-text "404 page not found" and the exec gave up while the command ran on to its end.
function scriptedHttp(steps: Step[]) {
  const sent: Array<{ cmd: string[] }> = [];
  const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
    sent.push(JSON.parse(String(init!.body)));
    const s = steps.shift();
    if (!s) throw new Error("no more answers scripted");
    return new Response(typeof s.body === "string" ? s.body : JSON.stringify(s.body), { status: s.status ?? 200 });
  }) as typeof fetch;
  return { http: new Http({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl }), sent };
}
const noPause = { pause: async () => undefined };
const single = () => assert.fail("no single call");

test("a wait that meets the edge's no-route 404 during a deploy is asked again", async () => {
  const noRoute = { status: 404, body: "404 page not found\n" };
  const { http, sent } = scriptedHttp([
    said("capsulate-exec:started\n"),
    noRoute,
    noRoute,
    noRoute,
    noRoute,
    { status: 502, body: "Bad Gateway" },
    said("capsulate-exec:done:3\nstart\nend\n"),
    said(""),
  ]);
  const r = await execInBackground(http, "sess-1", ["sleep", "200"], { timeoutSec: 300 }, single, noPause);
  assert.equal(r.exitCode, 3);
  assert.equal(r.stdout, "start\nend\n");
  assert.equal(sent.length, 8);
});

test("the API's own 404 (the capsule is gone) is not asked again", async () => {
  const { http, sent } = scriptedHttp([said("capsulate-exec:started\n"), { status: 404, body: "Session not found\n" }]);
  await assert.rejects(
    execInBackground(http, "sess-1", ["sleep", "200"], { timeoutSec: 300 }, single, noPause),
    (e: unknown) => e instanceof CapsulateError && e.status === 404 && /Lost contact .*\(Session not found\)\. It goes on running/.test(e.message),
  );
  assert.equal(sent.length, 2);
});

test("a wait that keeps failing gives up after 8 asks and says where the output is", async () => {
  const noRoute = { status: 404, body: "404 page not found" };
  const { http, sent } = scriptedHttp([said("capsulate-exec:started\n"), ...Array.from({ length: 8 }, () => noRoute)]);
  await assert.rejects(
    execInBackground(http, "sess-1", ["sleep", "200"], { timeoutSec: 300 }, single, noPause),
    /Lost contact with the capsule while the command runs in the background \(404 page not found\)\. It goes on running there, with its output in \/tmp\/capsulate-exec-\w+\/out/,
  );
  assert.equal(sent.length, 9);
});
