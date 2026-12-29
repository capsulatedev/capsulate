// Runs (Phase SK): a skill's procedure in the background, waiting for you where run_actions would stop.
//
//   cap skill run krita-painting --capsule <id> --input subject="a cat" --wait
//   cap runs list --skill krita-painting
//   cap runs answer <runId> hex=#6f8b85          answer a run's question
//   cap runs retry <runId> | skip <runId> | fix <runId> @steps.json
//   cap runs wait <runId> | get <runId> | cancel <runId>
//   cap task "Sum the invoices in ~/Downloads" --capsule <id> --model anthropic --key ANTHROPIC_KEY -w
//   cap task "Total the sheet" --capsule <id> --file ./invoices.xlsx -e SHEET_PASSWORD=... -w
//   cap runs reply <runId> "Economy"                answer a task's question
//
// `cap run` (without the s) runs code on a capsule; these are runs of skills and tasks.

import type { Command } from "commander";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Capsulate, InboxItem, Run, RunModel, RunStep, RunUsage, TaskFile } from "@capsulate/sdk";
import { withClient, parseKeyVals } from "./_shared.js";
import { envFromFlags } from "../dotenv.js";
import { exitWith, info, result, table } from "../output.js";

/** Who does a task, in words: "the Capsulate model", "Claude Code with the key ANTHROPIC_KEY". */
export function modelWords(m: RunModel): string {
  const who = m.provider === "capsulate" ? "the Capsulate model" : `${m.agent === "claude-code" ? "Claude Code" : "the Capsulate agent"} with the key ${m.key}`;
  return m.name ? `${who} (${m.name})` : who;
}

/** What a task's model used, in one line. */
export function usageWords(u: RunUsage): string {
  const parts = [`${u.modelCalls} model calls`, `${u.inputTokens} input and ${u.outputTokens} output tokens`];
  if (u.tokenCredits) parts.push(`${u.tokenCredits} credits`);
  return parts.join(", ");
}

/** A run in a few lines: where it is, and what it needs when it waits. */
export function describeRun(r: Run): string {
  const took = `${(r.workMs / 1000).toFixed(1)} s`;
  const lines = r.task
    ? [`${r.runId}  ${r.status}  task by ${r.model ? modelWords(r.model) : "a model"}${r.freeRun ? " (free run)" : ""}  ${r.done} actions  ${took}`]
    : [
        `${r.runId}  ${r.status}${r.skillName ? `  ${r.skillName}${r.version ? ` v${r.version}` : ""}${r.procedure ? `:${r.procedure}` : ""}` : ""}` +
          `  ${r.done} steps (${r.replayed} replayed, ${r.asked} asked, ${r.fixed} fixed)  ${took}`,
      ];
  const w = r.waiting;
  if (w?.reason === "ask" && r.task) {
    lines.push(`  It asks: ${w.question}`);
    if (w.options?.length) lines.push(`  Options: ${w.options.join(", ")}`);
    lines.push(`  Answer: cap runs reply ${r.runId} "..."`);
  } else if (w?.reason === "ask") {
    lines.push(`  It asks: ${w.question}`);
    if (w.options?.length) lines.push(`  Options: ${w.options.join(", ")}`);
    lines.push(`  Answer: cap runs answer ${r.runId} ${(w.gives ?? ["value"]).map((g) => `${g}=...`).join(" ")}`);
  } else if (w) {
    lines.push(`  Stuck at ${w.where ?? "a step"}${w.step ? ` (${w.step.do})` : ""}: ${w.error ?? w.reason}`);
    lines.push(`  Then: cap runs retry ${r.runId} | cap runs skip ${r.runId} | cap runs fix ${r.runId} @steps.json`);
  }
  if (r.error) lines.push(`  ${r.error}`);
  if (r.report) lines.push(`  Report: ${r.report}`);
  if (r.usage) lines.push(`  Used: ${usageWords(r.usage)}`);
  if (r.outcome?.proposedVersion) lines.push(`  The fixes are proposed as version ${r.outcome.proposedVersion}: cap skill versions ${r.skillName}`);
  return lines.join("\n");
}

function stepLine(s: NonNullable<Run["steps"]>[number]): string {
  return `  ${String(s.seq).padStart(4)}. ${(s.where ? `${s.where} ` : "").padEnd(28)}${s.do.padEnd(14)} ${s.kind.padEnd(9)} ${String(s.ms).padStart(5)} ms${s.ok ? "" : `  ${s.error ?? ""}`}`;
}

/** Follows a run until it ends or needs you, printing its steps as they run. Exits 2 when it waits, 1 when it failed. */
async function follow(client: Capsulate, runId: string, quiet: boolean): Promise<Run> {
  const r = await client.runs.wait(runId, {
    onProgress: (x) => {
      if (!quiet) for (const s of x.steps ?? []) info(stepLine(s));
    },
  });
  return r;
}

function exitFor(r: Run): void {
  if (r.status === "needs_input" || r.status === "needs_help") exitWith(2);
  if (r.status === "failed" || r.status === "cancelled") exitWith(1);
}

function readStepsArg(arg: string): RunStep[] {
  const raw = arg === "-" ? readFileSync(0, "utf8") : arg.startsWith("@") ? readFileSync(arg.slice(1), "utf8") : arg;
  const v = JSON.parse(raw);
  const steps = Array.isArray(v) ? v : v?.steps;
  if (!Array.isArray(steps)) throw new Error(`steps must be a JSON list of {"do": verb, ...fields}`);
  return steps as RunStep[];
}

/** cap skill run <skill> ... (registered under `cap skill`). */
export function registerSkillRun(skill: Command): void {
  skill
    .command("run <skill>")
    .description("Run a skill's procedure in the background on a capsule (or a new one with --launch)")
    .option("--capsule <id>", "The capsule to run on")
    .option("--launch", "Launch the skill's environment for the run (destroyed after, unless --keep)")
    .option("--keep", "Keep the launched capsule after the run")
    .option("--procedure <name>", "The procedure (default main)")
    .option("--skill-version <n>", "The skill version (default the current one)")
    .option("-i, --input <KEY=VALUE...>", "The skill's inputs (a JSON value or text)")
    .option("--steps <json>", "Steps to run instead of a procedure (JSON list, @file or - for stdin)")
    .option("-w, --wait", "Follow the run until it ends or needs you (exit 2 when it waits)")
    .action((ref: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const o = command.opts<{ capsule?: string; launch?: boolean; keep?: boolean; procedure?: string; skillVersion?: string; input?: string[]; steps?: string; wait?: boolean }>();
        if (!o.capsule && !o.launch) throw new Error("Give --capsule <id>, or --launch to start the skill's environment.");
        const inputs: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(parseKeyVals(o.input ?? []))) {
          try {
            inputs[k] = JSON.parse(v);
          } catch {
            inputs[k] = v;
          }
        }
        const run = await client.runs.start({
          sessionId: o.capsule,
          launch: o.launch,
          keep: o.keep,
          skill: ref,
          procedure: o.procedure,
          version: o.skillVersion ? parseInt(o.skillVersion, 10) : undefined,
          inputs: Object.keys(inputs).length ? inputs : undefined,
          steps: o.steps ? (readStepsArg(o.steps) as never) : undefined,
        });
        if (!o.wait) {
          result(run, (r: Run) => `Started ${r.runId}. Follow it: cap runs wait ${r.runId}`);
          return;
        }
        const r = await follow(client, run.runId, false);
        result(r, describeRun);
        exitFor(r);
      }),
    );
}

/** cap skill rehearse and cap skill weekly (registered under `cap skill`). */
export function registerSkillRehearse(skill: Command): void {
  skill
    .command("rehearse <skill> <version>")
    .description("Rehearse a version in a fresh capsule from its environment (or --capsule): its fingerprint and checks")
    .option("--capsule <id>", "Rehearse on this capsule instead of a fresh one")
    .option("--keep", "Keep the fresh capsule after the rehearsal")
    .option("-w, --wait", "Follow the rehearsal until it ends (exit 1 when it fails)")
    .action((ref: string, version: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const o = command.opts<{ capsule?: string; keep?: boolean; wait?: boolean }>();
        const run = await client.skills.rehearse(ref, parseInt(version, 10), { sessionId: o.capsule, keep: o.keep });
        if (!o.wait) {
          result(run, (r: Run) => `Rehearsing ${ref} version ${version}: ${r.runId}. Follow it: cap runs wait ${r.runId}`);
          return;
        }
        const r = await follow(client, run.runId, false);
        result(r, (x: Run) => {
          const lines = [describeRun(x)];
          for (const c of [...(x.outcome?.fingerprint ?? []), ...(x.outcome?.checks ?? [])]) {
            lines.push(`  ${c.ok ? "passed" : "FAILED"}  ${c.name}${c.ok ? "" : `: ${c.error ?? ""}`}`);
          }
          if (x.status === "succeeded") lines.push(`  Approve it: cap skill approve ${ref} ${version}`);
          return lines.join("\n");
        });
        exitFor(r);
      }),
    );

  skill
    .command("weekly <skill> <onOrOff>")
    .description("Rehearse the current version every week, as you, to notice when the software changes")
    .action((ref: string, onOrOff: string, _o, command: Command) =>
      withClient(command, async (client) => {
        if (onOrOff !== "on" && onOrOff !== "off") throw new Error("Say on or off.");
        const d = await client.skills.setWeekly(ref, onOrOff === "on");
        result(d, () => (d.skill.rehearseWeekly ? `${ref} is rehearsed every week.` : `${ref} is no longer rehearsed every week.`));
      }),
    );
}

export function registerInbox(program: Command): void {
  program
    .command("inbox")
    .description("What waits for someone in the team: runs that ask or are stuck, versions to approve, failed rehearsals, changed software")
    .action((_o, command: Command) =>
      withClient(command, async (client) => {
        const items = await client.inbox.list();
        result(items, (rows: InboxItem[]) =>
          rows.length === 0
            ? "Nothing waits for you."
            : rows
                .map((it) => {
                  const next =
                    it.kind === "run_needs_input" || it.kind === "run_needs_help"
                      ? `cap runs get ${it.runId}`
                      : it.kind === "version_proposed" || it.kind === "rehearsal_failed"
                        ? `cap skill versions ${it.skillName}`
                        : `cap skill get ${it.skillName}`;
                  return `${it.title}${it.detail ? `\n    ${it.detail}` : ""}\n    ${next}`;
                })
                .join("\n"),
        );
      }),
    );
}

export function registerRuns(program: Command): void {
  const runs = program.command("runs").description("Runs of skills and tasks: follow them, answer them, unstick them");

  runs
    .command("list")
    .description("The team's runs, newest first")
    .option("--skill <name>", "Only this skill's")
    .option("--capsule <id>", "Only this capsule's")
    .option("--status <status>", "Only runs in this status (needs_input,needs_help for the ones waiting for you)")
    .option("--limit <n>", "At most this many")
    .action((_o, command: Command) =>
      withClient(command, async (client) => {
        const o = command.opts<{ skill?: string; capsule?: string; status?: string; limit?: string }>();
        const list = await client.runs.list({ skill: o.skill, sessionId: o.capsule, status: o.status, limit: o.limit ? parseInt(o.limit, 10) : undefined });
        result(list, (rows: Run[]) =>
          rows.length === 0
            ? "No runs."
            : table(
                rows.map((r) => ({
                  run: r.runId,
                  status: r.status,
                  skill: r.skillName ? `${r.skillName}${r.version ? ` v${r.version}` : ""}` : "",
                  steps: r.done,
                  work: `${(r.workMs / 1000).toFixed(1)} s`,
                  started: String(r.createdAt).slice(0, 19).replace("T", " "),
                })),
                ["run", "status", "skill", "steps", "work", "started"],
              ),
        );
      }),
    );

  runs
    .command("get <runId>")
    .description("A run and its steps")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.runs.get(id);
        result(r, (x: Run) => [describeRun(x), ...(x.steps ?? []).slice(-30).map(stepLine)].join("\n"));
      }),
    );

  runs
    .command("wait <runId>")
    .description("Follow a run until it ends or needs you (exit 2 when it waits, 1 when it failed)")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await follow(client, id, false);
        result(r, describeRun);
        exitFor(r);
      }),
    );

  runs
    .command("answer <runId> <values...>")
    .description("Answer a run's question: KEY=VALUE for each value it asks for")
    .option("-w, --wait", "Then follow the run")
    .action((id: string, values: string[], _o, command: Command) =>
      withClient(command, async (client) => {
        const parsed: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(parseKeyVals(values))) {
          try {
            parsed[k] = JSON.parse(v);
          } catch {
            parsed[k] = v;
          }
        }
        await client.runs.answer(id, parsed);
        await afterContinue(client, id, command);
      }),
    );

  runs
    .command("reply <runId> <answer...>")
    .description("Answer a task's question (the model asked you something)")
    .option("-w, --wait", "Then follow the run")
    .action((id: string, words: string[], _o, command: Command) =>
      withClient(command, async (client) => {
        await client.runs.reply(id, words.join(" "));
        await afterContinue(client, id, command);
      }),
    );

  runs
    .command("models")
    .description("Which models the team's tasks may run on now")
    .action((_o, command: Command) =>
      withClient(command, async (client) => {
        const m = await client.runs.models();
        result(m, (x: typeof m) => {
          if (!x.on) return "Tasks are not switched on on this server yet.";
          const c = x.capsulate;
          const ours = !c.available
            ? `The Capsulate model: not now (${c.reason ?? "not open to the team"}).`
            : c.freeRun
              ? `The Capsulate model: your free run, up to ${c.ceilingCredits} credits and ${c.minutes} minutes (--model capsulate).`
              : `The Capsulate model: ${c.marginPercent} % over the list price per token, at most ${c.ceilingCredits} credits a run (--model capsulate).`;
          return [
            ours,
            "Your own Anthropic key: --model anthropic --key <NAME> (add --claude-code to have Claude Code do it in a Linux desktop).",
            "Your own OpenAI key: --model openai --key <NAME>.",
          ].join("\n");
        });
      }),
    );

  for (const [name, desc] of [
    ["retry", "Run the stuck step again"],
    ["skip", "Go on without the stuck step"],
  ] as const) {
    runs
      .command(`${name} <runId>`)
      .description(desc)
      .option("-w, --wait", "Then follow the run")
      .action((id: string, _o, command: Command) =>
        withClient(command, async (client) => {
          if (name === "retry") await client.runs.retry(id);
          else await client.runs.skip(id);
          await afterContinue(client, id, command);
        }),
      );
  }

  runs
    .command("fix <runId> <steps>")
    .description("Run these steps instead of the stuck one (JSON list, @file or -); they become a proposed version of the skill")
    .option("--note <text>", "What was wrong")
    .option("-w, --wait", "Then follow the run")
    .action((id: string, stepsArg: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const o = command.opts<{ note?: string }>();
        await client.runs.fix(id, readStepsArg(stepsArg), o.note);
        await afterContinue(client, id, command);
      }),
    );

  runs
    .command("cancel <runId>")
    .description("Stop a run")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.runs.cancel(id);
        result(r, describeRun);
      }),
    );
}

async function afterContinue(client: Capsulate, id: string, command: Command): Promise<void> {
  const o = command.opts<{ wait?: boolean }>();
  if (!o.wait) {
    result({ runId: id, continued: true }, () => `Continued ${id}. Follow it: cap runs wait ${id}`);
    return;
  }
  const r = await follow(client, id, false);
  result(r, describeRun);
  exitFor(r);
}

/** The model a `cap task` names: --model capsulate, or anthropic or openai with --key (a saved model key's name). */
export function taskModel(o: { model?: string; key?: string; modelName?: string; claudeCode?: boolean }): RunModel {
  const provider = o.model ?? (o.key ? "anthropic" : "capsulate");
  if (provider !== "capsulate" && provider !== "anthropic" && provider !== "openai") throw new Error("--model is capsulate, anthropic or openai.");
  if (provider !== "capsulate" && !o.key) throw new Error(`--model ${provider} needs --key <NAME>: the name of a model key saved in the team's settings.`);
  if (provider === "capsulate" && o.key) throw new Error("The Capsulate model takes no key (it is paid in credits). Leave out --key, or give --model anthropic.");
  if (o.claudeCode && provider !== "anthropic") throw new Error("--claude-code runs Claude Code with your own Anthropic key: give --model anthropic --key <NAME>.");
  const m: RunModel = { provider };
  if (o.key) m.key = o.key;
  if (o.modelName) m.name = o.modelName;
  if (o.claudeCode) m.agent = "claude-code";
  return m;
}

const int = (v: string | undefined, what: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${what} is a whole number above 0.`);
  return n;
};

/** A task's variables (-e and --env-file, -e wins) and files (--file, each by its own name) from the flags. */
export function taskExtras(
  o: { env?: string[]; envFile?: string[]; file?: string[] },
  read: (path: string) => Uint8Array = (p) => readFileSync(p),
): { env?: Record<string, string>; files?: TaskFile[] } {
  const env = envFromFlags(o.envFile, o.env ? parseKeyVals(o.env) : undefined, (p) => new TextDecoder().decode(read(p)));
  const files = (o.file ?? []).map((p) => {
    let content: Uint8Array;
    try {
      content = read(p);
    } catch (e: any) {
      throw new Error(`Cannot read --file ${p}: ${e?.code === "ENOENT" ? "no such file" : e?.message ?? e}`);
    }
    return { name: basename(p), content };
  });
  return { ...(env && Object.keys(env).length ? { env } : {}), ...(files.length ? { files } : {}) };
}

/** cap task "<words>": a model does a job on a capsule's screen (decision 95). */
export function registerTask(program: Command): void {
  program
    .command("task <words...>")
    .description("Have a model do a job in plain words on a capsule (each action is a step; follow it with -w)")
    .option("--capsule <id>", "The capsule to work on")
    .option("--template <id>", "Or launch a new capsule from this template for the task")
    .option("--size <size>", "The new capsule's size")
    .option("--keep", "Keep the new capsule after the task")
    .option("--model <provider>", "capsulate (paid in credits; the default), anthropic or openai (your own key)")
    .option("--key <name>", "The name of the team's model key (saved in the team's settings); alone, it means --model anthropic")
    .option("--model-name <id>", "A model id instead of the default")
    .option("--claude-code", "Have Claude Code do it inside the desktop (Linux, your Anthropic key)")
    .option("--max-minutes <n>", "Stop after this many minutes of work")
    .option("--max-steps <n>", "Stop after this many actions")
    .option("--max-credits <n>", "Spend at most this many credits on the Capsulate model's tokens")
    .option("-e, --env <KEY=VAL...>", "The task's variables: a new capsule gets them at launch, a running one as secrets")
    .option("--env-file <path...>", "The task's variables from a .env file (-e wins over it)")
    .option("--file <path...>", "Copy these files to the desktop before the task starts (needs --capsule; at most 5, 10 MiB each)")
    .option("--files-dir <dir>", "Where --file goes on the capsule (default /home/capsulate/Desktop)")
    .option("-w, --wait", "Follow the task until it ends or asks you something (exit 2 when it waits)")
    .action((words: string[], _o, command: Command) =>
      withClient(command, async (client) => {
        const o = command.opts<{
          capsule?: string; template?: string; size?: string; keep?: boolean; model?: string; key?: string; modelName?: string;
          claudeCode?: boolean; maxMinutes?: string; maxSteps?: string; maxCredits?: string; wait?: boolean;
          env?: string[]; envFile?: string[]; file?: string[]; filesDir?: string;
        }>();
        if (!o.capsule === !o.template) throw new Error("Give --capsule <id>, or --template <id> to launch a new capsule for the task.");
        if (o.size && !o.template) throw new Error("--size is for a new capsule (--template).");
        if ((o.file?.length || o.filesDir) && !o.capsule) {
          throw new Error("--file goes to a running capsule: launch it first (cap launch), then give --capsule <id>.");
        }
        const extras = taskExtras(o);
        const limits = { maxMinutes: int(o.maxMinutes, "--max-minutes"), maxSteps: int(o.maxSteps, "--max-steps"), maxCredits: int(o.maxCredits, "--max-credits") };
        const run = await client.runs.task(words.join(" "), {
          sessionId: o.capsule,
          capsule: o.template ? { templateId: o.template, ...(o.size ? { size: o.size } : {}) } : undefined,
          keep: o.keep,
          model: taskModel(o),
          limits: Object.values(limits).some((v) => v !== undefined) ? limits : undefined,
          ...extras,
          ...(o.filesDir ? { filesDir: o.filesDir } : {}),
        });
        if (!o.wait) {
          result(run, (r: Run) => `Started ${r.runId}. Follow it: cap runs wait ${r.runId}`);
          return;
        }
        const r = await follow(client, run.runId, false);
        result(r, describeRun);
        exitFor(r);
      }),
    );
}
