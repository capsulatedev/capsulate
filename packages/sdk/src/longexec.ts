// Long commands through the public API (BUG-131). api.capsulate.dev sits behind Cloudflare, which ends any request
// that has no answer after about 2 minutes (HTTP 524), so a single exec call cannot wait for a command that runs up to
// its 600 s timeout. A command with a timeout above EXEC_SINGLE_CALL_MAX_SEC therefore runs as a background job in the
// capsule: one short call starts it with its output going to files, then calls that each wait inside the capsule for up
// to a minute for it to end, then one call reads the output and one removes the files. The caller gets the same
// ExecResult as before, and no server change is needed.

import type { Http } from "./http.js";
import { CapsulateError } from "./errors.js";
import type { ExecOptions, ExecResult } from "./types.js";

/** A command whose timeout is at most this many seconds runs in one call, as before: well inside the edge's limit. */
export const EXEC_SINGLE_CALL_MAX_SEC = 90;
/** The longest one waiting call stays in the capsule before it answers "still running". */
export const POLL_WAIT_MAX_SEC = 60;
/** Where a job's files live in the capsule; the starter removes its own older than a day. */
export const JOB_DIR_PREFIX = "/tmp/capsulate-exec-";

const HEADER = "capsulate-exec:";

/** Runs a polled job: argv `poll <waitSec> <final>`, its folder is its own. Prints a header line, then (when the
 *  command ended, or on the last wait) the command's stdout, and its stderr on stderr. "lost": the job's shell is gone
 *  without an exit code (killed). */
const POLL_SCRIPT = `d=$(dirname "$0"); n=$(($1 * 5))
while [ ! -f "$d/rc" ] && [ "$n" -gt 0 ]; do
  if [ -f "$d/pid" ] && ! kill -0 "$(cat "$d/pid")" 2>/dev/null; then
    sleep 0.2; [ -f "$d/rc" ] || { echo ${HEADER}lost; cat "$d/out"; cat "$d/err" >&2; exit 0; }
  fi
  sleep 0.2; n=$((n - 1))
done
if [ -f "$d/rc" ]; then echo "${HEADER}done:$(cat "$d/rc")"
else echo ${HEADER}running; [ "$2" = 1 ] || exit 0; fi
cat "$d/out"; cat "$d/err" >&2`;

/**
 * Starts a job: argv `<dir> <stdin 0|1> <command...>`. It runs as the exec would (same user, working directory and
 * variables, since the API's exec wrapper runs this script), in its own session with every stream on a file, so the
 * exec that started it ends at once. Prints `started` only after the job is launched; any other answer means nothing
 * was started.
 */
const START_SCRIPT = `d=$1 i=$2; shift 2
find /tmp -maxdepth 1 -name 'capsulate-exec-*' -user "$(id -u)" -mmin +1440 -exec rm -rf {} + 2>/dev/null
command -v setsid >/dev/null 2>&1 || { echo ${HEADER}nosetsid; exit 0; }
mkdir -m 700 "$d" || { echo ${HEADER}nodir; exit 0; }
if [ "$i" = 1 ]; then cat > "$d/in"; else : > "$d/in"; fi
cat > "$d/poll" <<'CAPSULATE_POLL'
${POLL_SCRIPT}
CAPSULATE_POLL
setsid /bin/sh -c 'd=$1; shift; echo $$ > "$d/pid"; "$@"; echo $? > "$d/rc.tmp"; mv "$d/rc.tmp" "$d/rc"' sh "$d" "$@" < "$d/in" > "$d/out" 2> "$d/err" &
echo ${HEADER}started`;

/** The start call's argv. Its first line names the command, so the capsule's activity feed and trace (which show the
 *  start of an exec's command line) say what runs, not only that a script does. */
export function startArgv(dir: string, cmd: string[], hasStdin: boolean): string[] {
  const label = cmd.join(" ").replace(/[\r\n]+/g, " ").slice(0, 200);
  const script = `# capsulate, long command in the background: ${label}\n${START_SCRIPT}`;
  return ["/bin/sh", "-c", script, "sh", dir, hasStdin ? "1" : "0", ...cmd];
}

export const pollArgv = (dir: string, waitSec: number, final: boolean) => ["/bin/sh", `${dir}/poll`, String(waitSec), final ? "1" : "0"];
const probeArgv = (dir: string) => [
  "/bin/sh",
  "-c",
  `if [ -d "$1" ]; then echo ${HEADER}started; else echo ${HEADER}absent; fi`,
  "sh",
  dir,
];

/** A program that only runs on Windows: PowerShell, cmd, a .exe or script, a drive or backslash path. A Windows
 *  capsule has no /bin/sh, so such a command keeps the single call. */
export function looksWindows(cmd: string[]): boolean {
  const p = cmd[0] ?? "";
  return /(^|[\\/])(powershell|pwsh|cmd)(\.exe)?$|\.(exe|bat|cmd|ps1)$/i.test(p) || /^[a-z]:/i.test(p) || p.includes("\\");
}

/** Whether exec runs this command as a background job: a timeout past the single call's limit that the API accepts
 *  (an invalid one is sent as is, so the API's own refusal comes back), and not a Windows program. */
export function runsInBackground(cmd: string[], timeoutSec?: number): boolean {
  return (
    typeof timeoutSec === "number" &&
    Number.isInteger(timeoutSec) &&
    timeoutSec > EXEC_SINGLE_CALL_MAX_SEC &&
    timeoutSec <= 600 &&
    !looksWindows(cmd)
  );
}

function jobId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "").slice(0, 20);
  const r = () => Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}${r()}${r()}`;
}

type State = "started" | "absent" | "running" | "done" | "lost" | "other";
interface Answer {
  state: State;
  code?: number;
  stdout: string;
  stderr: string;
}

/** Splits our header line off an answer. No header (a missing job folder, a capsule without /bin/sh): "other". */
export function readAnswer(r: Pick<ExecResult, "stdout" | "stderr">): Answer {
  const all = r.stdout ?? "";
  const nl = all.indexOf("\n");
  const head = nl < 0 ? all : all.slice(0, nl);
  const rest = nl < 0 ? "" : all.slice(nl + 1);
  const m = /^capsulate-exec:(started|absent|running|lost|done:(-?\d+))$/.exec(head);
  if (!m) return { state: "other", stdout: all, stderr: r.stderr ?? "" };
  if (m[2] !== undefined) return { state: "done", code: Number(m[2]), stdout: rest, stderr: r.stderr ?? "" };
  return { state: m[1] as State, stdout: rest, stderr: r.stderr ?? "" };
}

/** The edge's own "no route" answer: Traefik's plain-text 404 while a deploy swaps the hub's containers (BUG-135). The
 *  API's 404 for a capsule that is gone reads differently, and is not asked again. */
const edgeNoRoute = (e: CapsulateError) => e.status === 404 && typeof e.body === "string" && /^404 page not found\s*$/.test(e.body);

/** Errors worth asking again for: the network, a gateway, the API's 502 when the node did not answer, or the edge with
 *  no route to the API for a moment. A wait is safe to repeat. */
const transient = (e: unknown) =>
  e instanceof CapsulateError &&
  (e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504 || (e.status >= 520 && e.status <= 524) || edgeNoRoute(e));

/** How many times one wait is asked, and the pause before each new ask: about 50 s in all, enough for a deploy's
 *  container swap. The command runs on in the capsule meanwhile. */
const POLL_ATTEMPTS = 8;
const retryPauseMs = (attempt: number) => Math.min(2000 * attempt, 10_000);

/** How execInBackground waits; tests shorten it. */
export interface BackgroundTuning {
  pollWaitMaxSec?: number;
  pause?: (ms: number) => Promise<void>;
}

type Post = (argv: string[], body: { stdin?: string; cwd?: string; timeoutSec: number }) => Promise<ExecResult>;

/**
 * Run a command as a background job in the capsule and wait for it, answering like a single exec. Past `timeoutSec`
 * it answers `timedOut` with the output so far and `outputDir`, and the command goes on running, as a single exec's
 * timeout does. `single` runs the command in one call; it is used when the capsule cannot start a job (no /bin/sh or
 * setsid), so such a capsule behaves as before.
 */
export async function execInBackground(
  http: Http,
  sessionId: string,
  cmd: string[],
  opts: ExecOptions & { timeoutSec: number },
  single: () => Promise<ExecResult>,
  tune: BackgroundTuning = {},
): Promise<ExecResult> {
  const path = `/sessions/${encodeURIComponent(sessionId)}/exec`;
  const post: Post = (argv, body) =>
    http.post<ExecResult>(path, { sessionId, cmd: argv, ...body }, { minTimeoutMs: body.timeoutSec * 1000 + 30_000 });
  const pause = tune.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxWait = tune.pollWaitMaxSec ?? POLL_WAIT_MAX_SEC;
  const dir = JOB_DIR_PREFIX + jobId();
  const t0 = Date.now();
  const deadline = t0 + opts.timeoutSec * 1000;

  let start: Answer;
  try {
    start = readAnswer(await post(startArgv(dir, cmd, !!opts.stdin), { stdin: opts.stdin || undefined, cwd: opts.cwd, timeoutSec: 30 }));
  } catch (e) {
    // The API could not run the starter (502): a capsule without /bin/sh, such as Windows, or a node that failed.
    // Ask whether the job's folder exists before running the command any other way, so it never runs twice.
    if (!(e instanceof CapsulateError) || e.status !== 502) throw e;
    let probe: Answer;
    try {
      probe = readAnswer(await post(probeArgv(dir), { timeoutSec: 15 }));
    } catch (p) {
      if (!(p instanceof CapsulateError) || p.status !== 502) throw e;
      probe = { state: "other", stdout: "", stderr: "" };
    }
    if (probe.state === "absent") throw e;
    start = probe;
  }
  if (start.state !== "started") return single();

  const lostContact = (e: unknown) => {
    const err = e as CapsulateError;
    return new CapsulateError(
      `Lost contact with the capsule while the command runs in the background (${err.message}). It goes on running ` +
        `there, with its output in ${dir}/out and ${dir}/err.`,
      { status: err.status, body: err.body, request: err.request, retryAfterSec: err.retryAfterSec },
    );
  };

  async function poll(waitSec: number, final: boolean): Promise<Answer> {
    for (let attempt = 1; ; attempt++) {
      try {
        return readAnswer(await post(pollArgv(dir, waitSec, final), { timeoutSec: waitSec + 15 }));
      } catch (e) {
        if (!transient(e) || attempt >= POLL_ATTEMPTS || Date.now() > deadline + 120_000) throw lostContact(e);
        await pause(retryPauseMs(attempt));
      }
    }
  }

  for (;;) {
    const left = deadline - Date.now();
    const final = left <= maxWait * 1000;
    const waitSec = Math.max(1, Math.ceil(Math.min(left, maxWait * 1000) / 1000));
    const a = await poll(waitSec, final);
    const durationMs = Date.now() - t0;
    if (a.state === "done" || a.state === "lost") {
      await post(["rm", "-rf", dir], { timeoutSec: 15 }).catch(() => undefined);
      if (a.state === "done") return { stdout: a.stdout, stderr: a.stderr, exitCode: a.code!, durationMs };
      const sep = a.stderr && !a.stderr.endsWith("\n") ? "\n" : "";
      return { stdout: a.stdout, stderr: `${a.stderr}${sep}capsulate: the command ended without an exit code (it was killed)\n`, exitCode: -1, durationMs };
    }
    if (a.state === "running") {
      if (final) return { stdout: a.stdout, stderr: a.stderr, exitCode: -1, timedOut: true, durationMs, outputDir: dir };
      continue;
    }
    throw new CapsulateError(
      `The background command's folder ${dir} is gone from the capsule (did it restart?), so its result is lost.`,
      { status: 0, request: { method: "POST", path } },
    );
  }
}
