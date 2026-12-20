// Speed test: how long Capsulate takes, timed from your own machine.
//
//   npm install
//   export CAPSULATE_API_KEY="cap_live_..."
//   npm start                                   # 10 rounds, ubuntu-22.04-headless, 1c2g
//   npm start -- --rounds 20 --json result.json  # more rounds, and the raw numbers as JSON
//
// Each round, one after the other (a Free account runs one capsule at a time):
//   create          launch a capsule until the API hands it over ready for commands
//   first command   the first command's round trip on that new capsule (echo ok)
//   snapshot        take a snapshot of its disk until the API says it is captured
// then it deletes the snapshot and destroys the capsule, waits until the capsule is gone, and starts the next round.
//
// Every time is wall clock on this machine, so it includes your network to the API. Every round counts: there is no
// hidden warm-up round, and a failed step is counted and printed, never dropped. The clean-up is not timed.

import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { Capsulate, CapsulateError, type Capsule } from "@capsulate/sdk";

type Phase = "create" | "firstCommand" | "snapshot";
const PHASES: Phase[] = ["create", "firstCommand", "snapshot"];
const LABEL: Record<Phase, string> = { create: "create", firstCommand: "first command", snapshot: "snapshot" };

interface Round {
  round: number;
  capsuleId?: string;
  region?: string;
  node?: string;
  ms: Partial<Record<Phase, number>>;
  /** The step that failed and why. A round stops at its first failed step. */
  failed?: { phase: Phase | "cleanup"; error: string };
  /** A clean-up that went wrong (not timed, does not fail the round). */
  cleanupError?: string;
}

// ---------- options ----------

function parseArgs(argv: string[]) {
  const o = {
    rounds: 10,
    template: "ubuntu-22.04-headless",
    size: "1c2g",
    region: undefined as string | undefined,
    json: undefined as string | undefined,
    // A round makes about 8 API requests. Starting one every 12 s keeps a Free key (60 requests a minute) well under
    // its limit; a paid plan can pass a smaller gap.
    gapSec: 12,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--rounds") o.rounds = Number(next());
    else if (a === "--template") o.template = next();
    else if (a === "--size") o.size = next();
    else if (a === "--region") o.region = next();
    else if (a === "--json") o.json = next();
    else if (a === "--gap-sec") o.gapSec = Number(next());
    else if (a === "--help" || a === "-h") {
      console.log("usage: npm start -- [--rounds 10] [--template ubuntu-22.04-headless] [--size 1c2g] [--region fsn1] [--json result.json] [--gap-sec 12]");
      process.exit(0);
    } else throw new Error(`unknown option ${a} (try --help)`);
  }
  if (!Number.isInteger(o.rounds) || o.rounds < 1 || o.rounds > 100) throw new Error("--rounds takes a whole number from 1 to 100");
  if (!Number.isFinite(o.gapSec) || o.gapSec < 0) throw new Error("--gap-sec takes a number of seconds, 0 or more");
  return o;
}

/** The installed SDK's version, read from its package.json; "unknown" if it cannot be found. */
function sdkVersion(): string {
  try {
    const entry = import.meta.resolve("@capsulate/sdk");
    const pkg = new URL("../package.json", entry);
    return String(JSON.parse(readFileSync(pkg, "utf8")).version ?? "unknown");
  } catch {
    return "unknown";
  }
}

// ---------- helpers ----------

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function describe(e: unknown): string {
  if (e instanceof CapsulateError) {
    const b = e.body as { code?: unknown } | undefined;
    const code = b && typeof b === "object" && typeof b.code === "string" ? ` ${b.code}` : "";
    return `${e.status}${code}: ${e.message}`;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Errors that will fail every later round too: stop instead of spending more. */
function isFatal(e: unknown): boolean {
  return e instanceof CapsulateError && (e.status === 401 || e.status === 402);
}

/** Wait until a destroyed capsule is gone, so the next launch is not refused by the one-at-a-time limit. */
async function waitGone(cap: Capsulate, id: string, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const c = await cap.capsules.get(id);
      if (c.status === "DESTROYED" || c.status === "ERROR") return;
    } catch (e) {
      if (e instanceof CapsulateError && e.status === 404) return;
      throw e;
    }
    await sleep(1_000);
  }
  throw new Error(`capsule ${id} was still not destroyed after ${timeoutMs / 1000} s`);
}

/** Nearest-rank percentile of sorted numbers. */
function percentile(sorted: number[], p: number): number {
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]!;
}

function median(sorted: number[]): number {
  const n = sorted.length;
  return n % 2 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
}

const fmt = (ms: number | undefined) => (ms === undefined ? "-" : `${Math.round(ms)} ms`);
const round1 = (ms: number) => Math.round(ms * 10) / 10;

// ---------- one round ----------

async function runRound(cap: Capsulate, n: number, opts: ReturnType<typeof parseArgs>): Promise<Round> {
  const r: Round = { round: n, ms: {} };
  let box: Capsule | undefined;
  let snapshotId: string | undefined;
  let phase: Phase = "create";
  try {
    let t = performance.now();
    box = await cap.capsules.launch(
      { template: opts.template, size: opts.size, ...(opts.region ? { region: opts.region } : {}) },
      { timeoutMs: 300_000, intervalMs: 1_000 },
    );
    r.ms.create = round1(performance.now() - t);
    r.capsuleId = box.id;
    r.region = typeof box.data.region === "string" ? box.data.region : undefined;
    r.node = typeof box.data.workerId === "string" ? box.data.workerId : undefined;

    phase = "firstCommand";
    t = performance.now();
    const out = await box.exec(["echo", "ok"]);
    r.ms.firstCommand = round1(performance.now() - t);
    if (out.exitCode !== 0 || out.stdout.trim() !== "ok") {
      delete r.ms.firstCommand;
      throw new Error(`the command answered exit ${out.exitCode}, stdout "${out.stdout.trim()}"`);
    }

    phase = "snapshot";
    t = performance.now();
    const snap = await box.checkpoint(`speed-test-${n}`);
    r.ms.snapshot = round1(performance.now() - t);
    snapshotId = snap.id;
  } catch (e) {
    r.failed = { phase, error: describe(e) };
    if (isFatal(e)) throw Object.assign(new Error(describe(e)), { round: r });
  } finally {
    // Clean-up, not timed. The snapshot first: it is addressed by its capsule's id.
    const problems: string[] = [];
    if (box && snapshotId) {
      await box.snapshots.delete(box.id, snapshotId).catch((e) => problems.push(`snapshot delete: ${describe(e)}`));
    }
    if (box) {
      const id = box.id;
      await box
        .destroy()
        .then(() => waitGone(cap, id))
        .catch((e) => problems.push(`destroy: ${describe(e)}`));
    }
    if (problems.length) r.cleanupError = problems.join("; ");
  }
  return r;
}

// ---------- main ----------

const apiKey = process.env.CAPSULATE_API_KEY;
if (!apiKey) {
  console.error("Set CAPSULATE_API_KEY first (dashboard: Settings, API and Keys).");
  process.exit(1);
}

let opts: ReturnType<typeof parseArgs>;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (e) {
  console.error((e as Error).message);
  process.exit(2);
}

const cap = new Capsulate({ apiKey, userAgent: "capsulate-speed-test/1" });
const baseUrl = process.env.CAPSULATE_BASE_URL ?? "https://api.capsulate.dev";
const meta = {
  date: new Date().toISOString(),
  sdk: `@capsulate/sdk ${sdkVersion()}`,
  node: process.version,
  api: baseUrl,
  template: opts.template,
  size: opts.size,
  region: opts.region ?? "any (the API picks)",
  rounds: opts.rounds,
  gapSec: opts.gapSec,
};

console.log(`Capsulate speed test, ${meta.date}`);
console.log(`${meta.sdk}, Node ${meta.node}, ${meta.api}`);
console.log(`${opts.template}, size ${opts.size}, region ${meta.region}, ${opts.rounds} rounds one after the other\n`);
console.log("round  create      first command  snapshot    region / node");

const rounds: Round[] = [];
let stoppedEarly: string | undefined;
let failedInARow = 0;
for (let n = 1; n <= opts.rounds; n++) {
  // Pace the rounds (not timed): the next one starts at least --gap-sec after the previous one started.
  const started = Date.now();
  let r: Round;
  try {
    r = await runRound(cap, n, opts);
  } catch (e) {
    r = (e as { round?: Round }).round ?? { round: n, ms: {}, failed: { phase: "create", error: describe(e) } };
    stoppedEarly = `stopped after round ${n}: ${describe(e)}`;
  }
  rounds.push(r);
  const where = [r.region, r.node].filter(Boolean).join(" / ") || "-";
  console.log(
    `${String(n).padStart(5)}  ${fmt(r.ms.create).padEnd(10)}  ${fmt(r.ms.firstCommand).padEnd(13)}  ${fmt(r.ms.snapshot).padEnd(10)}  ${where}`,
  );
  if (r.failed) console.log(`       FAILED at ${LABEL[r.failed.phase as Phase] ?? r.failed.phase}: ${r.failed.error}`);
  if (r.cleanupError) console.log(`       clean-up: ${r.cleanupError} (check the dashboard for a leftover capsule or snapshot)`);
  if (stoppedEarly) break;
  failedInARow = r.failed ? failedInARow + 1 : 0;
  if (failedInARow >= 3) {
    stoppedEarly = "stopped after three failed rounds in a row";
    break;
  }
  if (n < opts.rounds) await sleep(Math.max(0, started + opts.gapSec * 1000 - Date.now()));
}

const summary: Record<string, unknown> = {};
console.log("\n               ok      median   p95      min      max");
for (const p of PHASES) {
  const ok = rounds.map((r) => r.ms[p]).filter((v): v is number => v !== undefined).sort((a, b) => a - b);
  const tried = rounds.filter((r) => r.ms[p] !== undefined || r.failed?.phase === p).length;
  const row = ok.length
    ? { ok: ok.length, tried, medianMs: median(ok), p95Ms: percentile(ok, 95), minMs: ok[0]!, maxMs: ok[ok.length - 1]! }
    : { ok: 0, tried };
  summary[p] = row;
  const cells = ok.length ? [row.medianMs, row.p95Ms, row.minMs, row.maxMs].map((v) => fmt(v as number).padEnd(8)).join(" ").trimEnd() : "no successful sample";
  console.log(`${LABEL[p].padEnd(14)} ${`${ok.length}/${tried}`.padEnd(7)} ${cells}`);
}
const failed = rounds.filter((r) => r.failed).length;
console.log(`\n${rounds.length - failed} of ${rounds.length} rounds completed, ${failed} failed.`);
if (stoppedEarly) console.log(stoppedEarly);

if (opts.json) {
  await writeFile(opts.json, JSON.stringify({ meta, summary, rounds, stoppedEarly }, null, 2) + "\n");
  console.log(`raw numbers written to ${opts.json}`);
}
process.exit(failed ? 1 : 0);
