// Runs (Phase SK, decision 56): a skill's procedure, or a list of steps, in the background. No 90-second limit;
// where run_actions stops, a run waits: an ask step waits for your answer, and a step that fails waits for a retry,
// a skip or the steps to run instead (kept as a proposed fix to the skill).
//
//   const run = await cap.runs.start({ sessionId: capsule.id, skill: "krita-painting", inputs: { subject: "a cat" } });
//   let r = await cap.runs.wait(run.runId);         // until it finishes or needs you
//   if (r.status === "needs_input") {                // r.waiting.question, r.waiting.gives
//     await cap.runs.answer(r.runId, { hex: "#6f8b85" });
//     r = await cap.runs.wait(r.runId);
//   }
//
// A task (decision 95) is a job in plain words that a model does on the capsule's screen; each action is a step:
//
//   const t = await cap.runs.task("Find the cheapest flight to Berlin on 12 Jan", {
//     sessionId: capsule.id, model: { provider: "anthropic", key: "ANTHROPIC_KEY" } });
//   let r = await cap.runs.wait(t.runId);            // needs_input when the model asks you something
//   if (r.status === "needs_input") {                // r.waiting.question
//     await cap.runs.reply(r.runId, "Economy");
//     r = await cap.runs.wait(r.runId);
//   }
//   console.log(r.report, r.usage);
//
// A task takes the capsule's variables and files too: env goes in a new capsule's launch body, or is set as secret
// variables on a running one; files are copied to the desktop before the model starts, and the task names them.

import type { ClientContext } from "../internal.js";
import { CapsulateError } from "../errors.js";
import * as I from "../interaction.js";
import type { Run, RunContinueInput, RunListOptions, RunModelOptions, RunStartInput, RunTaskOptions, TaskFile } from "../types.js";
import type { RunStep } from "../actions.js";

const enc = encodeURIComponent;

/** Where a task's files go by default: a Linux desktop's Desktop folder, where the dashboard puts them too. */
export const TASK_FILES_DIR = "/home/capsulate/Desktop";
/** A task's files: at most this many, each at most TASK_FILE_MAX_BYTES (as the dashboard's composer). */
export const TASK_FILES_MAX = 5;
export const TASK_FILE_MAX_BYTES = 10 * 1024 * 1024;

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** Why a task's variables or files cannot go as given, or undefined. */
export function checkTaskExtras(opts: Pick<RunTaskOptions, "sessionId" | "env" | "files">): string | undefined {
  for (const name of Object.keys(opts.env ?? {})) {
    if (!ENV_NAME.test(name)) return `variable name ${JSON.stringify(name)}: letters, digits and _ only, not starting with a digit`;
  }
  const files = opts.files ?? [];
  if (files.length === 0) return undefined;
  if (!opts.sessionId) return "files go to a running capsule: launch it first (capsules.create) and pass sessionId";
  if (files.length > TASK_FILES_MAX) return `at most ${TASK_FILES_MAX} files a task`;
  const seen = new Set<string>();
  for (const f of files) {
    if (!f.name || f.name.startsWith(".") || /[\\/\u0000]/.test(f.name)) return `file name ${JSON.stringify(f.name)}: a plain name, no folder, not starting with a dot`;
    if (seen.has(f.name)) return `file ${f.name} is given twice`;
    seen.add(f.name);
    const size = typeof f.content === "string" ? new TextEncoder().encode(f.content).length : f.content.byteLength;
    if (size > TASK_FILE_MAX_BYTES) return `file ${f.name} is over 10 MiB`;
  }
  return undefined;
}

/** The line a task's words get so the model knows where its files are (the same words as the dashboard's). */
export function taskFilesLine(files: TaskFile[], dir = TASK_FILES_DIR): string {
  if (files.length === 0) return "";
  return `\n\nThe files for this task are on the desktop, in ${dir}: ${files.map((f) => f.name).join(", ")}.`;
}

const finished = (s: string) => s === "succeeded" || s === "failed" || s === "cancelled";
const waiting = (s: string) => s === "needs_input" || s === "needs_help";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// A dropped request (status 0: a reset, a timeout) or a gateway's answer instead of the API's.
const transient = (err: unknown) => err instanceof CapsulateError && [0, 502, 503, 504].includes(err.status);

export class Runs {
  constructor(private readonly ctx: ClientContext) {}

  /** Start a run. With skill and no steps, its procedure runs (main by default) with inputs. */
  async start(input: RunStartInput): Promise<Run> {
    const body: Record<string, unknown> = { ...input };
    if (!body.teamId && !input.sessionId) {
      const tid = await this.ctx.resolveTeamId().catch(() => undefined);
      if (tid) body.teamId = tid;
    }
    return this.ctx.http.post<Run>("/runs", body);
  }

  /** Start a task: a model does the job on the capsule (sessionId, or capsule to launch one). model is the Capsulate
   *  model ({ provider: "capsulate" }, paid in credits) or the team's own key by name ({ provider: "anthropic",
   *  key: "ANTHROPIC_KEY" } or { provider: "openai", key: "OPENAI_KEY" }; with an Anthropic key, agent "claude-code"
   *  has Claude Code do it inside a Linux capsule). env gives the task's variables and files its files (on a
   *  running capsule), both in place before the model starts. */
  async task(task: string, opts: RunTaskOptions): Promise<Run> {
    const { env, files, filesDir, ...rest } = opts;
    const problem = checkTaskExtras(opts);
    if (problem) throw new Error(`runs.task: ${problem}`);
    const vars = env && Object.keys(env).length > 0 ? env : undefined;
    const input: RunStartInput = { ...rest, task };
    if (vars && rest.capsule) {
      // A new capsule takes them at launch; the server keeps their names only (SEC-213).
      input.capsule = { ...rest.capsule, env: { ...((rest.capsule.env as Record<string, string> | undefined) ?? {}), ...vars } };
    } else if (vars && rest.sessionId) {
      await I.setEnv(this.ctx.http, rest.sessionId, vars, true);
    }
    if (files && files.length > 0 && rest.sessionId) {
      const dir = (filesDir ?? TASK_FILES_DIR).replace(/\/+$/, "");
      for (const f of files) await I.writeFile(this.ctx.http, rest.sessionId, `${dir}/${f.name}`, f.content);
      input.task = task + taskFilesLine(files, dir);
    }
    return this.start(input);
  }

  /** Which models the team's tasks may run on now, and why the Capsulate model is not open when it is not. */
  async models(teamId?: string): Promise<RunModelOptions> {
    const tid = teamId ?? (await this.ctx.resolveTeamId().catch(() => undefined));
    return this.ctx.http.get<RunModelOptions>("/runs/models", { query: tid ? { teamId: tid } : {} });
  }

  /** The run. waitMs (at most 25000) waits for news; after (a done count) returns only the steps after it. */
  async get(runId: string, opts: { waitMs?: number; after?: number } = {}): Promise<Run> {
    const query: Record<string, string> = {};
    if (opts.waitMs) query.waitMs = String(Math.min(opts.waitMs, 25_000));
    if (opts.after !== undefined) query.after = String(opts.after);
    return this.ctx.http.get<Run>(`/runs/${enc(runId)}`, { query });
  }

  /**
   * Wait until the run finishes or needs you (needs_input, needs_help), long-polling. onProgress sees the steps as
   * they run. Gives up after timeoutMs (default 30 minutes) and returns the run as it is. The run lives on the
   * server, so a poll the network drops (a reset, a gateway's 502, 503 or 504) is asked again, a little later each
   * time, until the deadline; any other error is thrown.
   */
  async wait(runId: string, opts: { timeoutMs?: number; onProgress?: (run: Run) => void } = {}): Promise<Run> {
    const deadline = Date.now() + (opts.timeoutMs ?? 30 * 60_000);
    let after = -1;
    let full: Run | undefined;
    let misses = 0;
    for (;;) {
      let r: Run;
      try {
        r = await this.get(runId, { waitMs: 25_000, after: after < 0 ? undefined : after });
        misses = 0;
      } catch (err) {
        if (!transient(err) || Date.now() >= deadline) throw err;
        misses++;
        await sleep(Math.min(500 * 2 ** (misses - 1), 8_000));
        continue;
      }
      if (full && r.steps) full = { ...r, steps: [...(full.steps ?? []), ...r.steps] };
      else full = r;
      if (r.steps?.length) opts.onProgress?.(r);
      after = r.done;
      if (finished(r.status) || waiting(r.status) || Date.now() >= deadline) return full;
    }
  }

  /** Answer a waiting run: values for its question, steps to run instead of a stuck step, or retry or skip. */
  async continue(runId: string, input: RunContinueInput): Promise<Run> {
    return this.ctx.http.post<Run>(`/runs/${enc(runId)}/continue`, input);
  }
  /** Answer the run's question with the values it asks for. */
  answer(runId: string, values: Record<string, unknown>, note?: string): Promise<Run> {
    return this.continue(runId, { values, note });
  }
  /** Answer a task's question (the model asked you something and waits). */
  reply(runId: string, answer: string): Promise<Run> {
    return this.continue(runId, { values: { answer } });
  }
  /** Run the stuck step again (after fixing what made it fail). */
  retry(runId: string): Promise<Run> {
    return this.continue(runId, { action: "retry" });
  }
  /** Go on without the stuck step. */
  skip(runId: string): Promise<Run> {
    return this.continue(runId, { action: "skip" });
  }
  /** Run these steps instead of the stuck one; they become a proposed version of the skill. */
  fix(runId: string, steps: RunStep[], note?: string): Promise<Run> {
    return this.continue(runId, { steps, note });
  }

  /** Stop the run (a waiting run at once, a running one at its next step). */
  async cancel(runId: string): Promise<Run> {
    return this.ctx.http.post<Run>(`/runs/${enc(runId)}/cancel`, {});
  }

  /** The team's runs, newest first, without their timelines. */
  async list(opts: RunListOptions = {}): Promise<Run[]> {
    const tid = opts.teamId ?? (await this.ctx.resolveTeamId().catch(() => undefined));
    const query: Record<string, string> = {};
    if (tid) query.teamId = tid;
    for (const k of ["skill", "sessionId", "status", "kind"] as const) {
      const v = opts[k];
      if (v) query[k] = v;
    }
    if (opts.limit) query.limit = String(opts.limit);
    const out = await this.ctx.http.get<{ runs: Run[] }>("/runs", { query });
    return out.runs ?? [];
  }
}
