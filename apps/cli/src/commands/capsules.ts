import type { Command } from "commander";
import type { DesktopScreenSize } from "@capsulate/sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { withClient, parseKeyVals } from "./_shared.js";
import { result, out, success, table, isJsonMode } from "../output.js";
import { envFromFlags } from "../dotenv.js";

const DOCS_URL = process.env.CAPSULATE_DOCS_URL || "https://docs.capsulate.dev";

function capsuleRow(c: any) {
  return {
    id: c.sessionId,
    status: c.status,
    template: c.templateId,
    size: c.size,
    region: c.region,
    created: c.createdAt ? String(c.createdAt).slice(0, 19).replace("T", " ") : "",
  };
}

export function registerCapsules(program: Command): void {
  // --- top-level convenience aliases ---
  program
    .command("launch")
    .description("Launch a new capsule (alias of `capsule create`)")
    .option("-t, --template <id>", "Template / OS / bundle id, e.g. ubuntu-22.04-headless (or give --skill)")
    .option("-s, --size <size>", "Resource size (default 1c2g, or the skill's)")
    .option("--skill <name>", "Launch the skill's environment and run its setup")
    .option("--skill-version <n>", "Launch this version of the skill (default the current one)")
    .option("-r, --region <region>", "Region: a code from the availability list (hel1, fsn1) or a country code (FI, DE); omit for automatic")
    .option("-b, --bundle <id>", "Software bundle to launch from (a ready-made app set on top of the template)")
    .option("--snapshot <id>", "Restore from a snapshot/template id")
    .option("--volume <id...>", "Persistent volume id(s) to attach")
    .option("-e, --env <KEY=VAL...>", "Environment variables to inject (visible inside the capsule: not for secrets)")
    .option("--env-file <path...>", "Read environment variables from a .env file (--env wins over it)")
    .option("--on-start <script>", "Shell script to run once ACTIVE")
    .option("--record", "Record the screen of a Linux desktop run onto its result page")
    .option("--no-record", "Do not record this run (desktop runs follow the server's default otherwise)")
    .option("--record-fps <n>", "The recording's frame rate, 1 to 30 (default 8); 30 for smooth motion")
    .option("--receipt", "Take a receipt of what the run changes on the computer (Linux; `cap changes <id>` reads it)")
    .option("--no-receipt", "Take no receipt (desktop runs follow the server's default otherwise)")
    .option("--timezone <zone>", "The computer's time zone, an IANA name (Asia/Tehran, Europe/Istanbul); Linux, Windows, Android")
    .option("--locale <locale>", "The computer's language and formats (fa_IR, tr_TR, ja_JP); Linux")
    .option("--keyboard <layout>", "The desktop's keyboard layout as XKB names it (ir, tr, de(nodeadkeys)); Linux desktops")
    .option("--screen <WxH>", "A desktop's screen size, e.g. 1920x1080 (default 1280x800; Windows takes 7 of the sizes; `cap screen-size` changes it later)")
    .option("--allow <dest...>", "Network allowlist: the capsule reaches only these IPv4 addresses, CIDR ranges and domain names (e.g. pypi.org *.pythonhosted.org)")
    .option("--no-network", "Launch with no internet access (an empty allowlist)")
    .option("--persistent", "Keep this computer: no time limit, it sleeps when idle and wakes on the next call (Linux, teams with persistent computers)")
    .option("--idle-minutes <n>", "With --persistent, minutes without use before it sleeps (5 to 1440, default 15)")
    .option("-w, --wait", "Wait until the capsule is ACTIVE before returning")
    .action((_o, command: Command) => doLaunch(command));

  program
    .command("ls")
    .description("List active capsules (alias of `capsule list`)")
    .action((_o, command: Command) => doList(command));

  // --- capsule <verb> ---
  const cap = program.command("capsule").description("Manage capsules (sandboxes)");

  cap
    .command("create")
    .description("Launch a new capsule")
    .option("-t, --template <id>", "Template / OS / bundle id (or give --skill)")
    .option("-s, --size <size>", "Resource size (default 1c2g, or the skill's)")
    .option("--skill <name>", "Launch the skill's environment and run its setup")
    .option("--skill-version <n>", "Launch this version of the skill")
    .option("-r, --region <region>", "Region hint")
    .option("-b, --bundle <id>", "Software bundle id")
    .option("--snapshot <id>", "Restore from snapshot/template id")
    .option("--volume <id...>", "Volume id(s) to attach")
    .option("-e, --env <KEY=VAL...>", "Env vars (visible inside the capsule: not for secrets)")
    .option("--env-file <path...>", "Env vars from a .env file (--env wins over it)")
    .option("--on-start <script>", "onStart script")
    .option("--record", "Record the screen (Linux desktops)")
    .option("--no-record", "Do not record this run")
    .option("--record-fps <n>", "Recording frame rate, 1 to 30 (default 8)")
    .option("--receipt", "Take a receipt of what the run changes (Linux)")
    .option("--no-receipt", "Take no receipt")
    .option("--timezone <zone>", "Time zone, an IANA name (Linux, Windows, Android)")
    .option("--locale <locale>", "Language and formats, e.g. fa_IR (Linux)")
    .option("--keyboard <layout>", "Keyboard layout, e.g. ir (Linux desktops)")
    .option("--screen <WxH>", "Screen size, e.g. 1920x1080 (desktops)")
    .option("--allow <dest...>", "Network allowlist (IPv4 addresses, CIDR ranges and domain names)")
    .option("--no-network", "No internet access (an empty allowlist)")
    .option("--persistent", "Persistent computer: sleeps when idle, wakes on the next call")
    .option("--idle-minutes <n>", "With --persistent, idle minutes before it sleeps (5 to 1440)")
    .option("-w, --wait", "Wait until ACTIVE")
    .action((_o, command: Command) => doLaunch(command));

  cap
    .command("list")
    .description("List active capsules")
    .action((_o, command: Command) => doList(command));

  cap
    .command("history")
    .description("List capsule history (includes destroyed)")
    .action((_o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.capsules.history();
        result(list, (rows: any[]) => table(rows.map(capsuleRow), ["id", "status", "template", "size", "region", "created"]));
      }),
    );

  cap
    .command("get <id>")
    .description("Show a capsule's full details")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const c = await client.capsules.get(id);
        out(c.data);
      }),
    );

  cap
    .command("destroy <id>")
    .description("Terminate a capsule")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.capsules.destroy(id);
        success(`Destroyed ${id}`);
      }),
    );

  cap
    .command("suspend <id>")
    .description("Suspend (pause) a capsule")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.capsules.suspend(id);
        success(`Suspended ${id}`);
      }),
    );

  cap
    .command("resume <id>")
    .description("Resume a suspended capsule")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.capsules.resume(id);
        success(`Resumed ${id}`);
      }),
    );

  // --- interaction ---
  program
    .command("exec <id> [command...]")
    .description("Run a command in a capsule, e.g. cap exec sess-123 python3 -c \"print(42)\"")
    // The command may contain its own flags (e.g. `python3 -c`). Don't let commander
    // treat them as exec's options, and reconstruct the command from raw argv so it
    // works even when a shell/npm-shim strips the `--` separator (Windows PowerShell).
    .allowUnknownOption(true)
    .allowExcessArguments(true)
    .option("--cwd <dir>", "Working directory (place before <id>)")
    .option("--timeout <sec>", "Seconds the command may run: default 30, at most 600; past 90 it runs in the background in the capsule and cap waits for it (place before <id>)", (v) => parseInt(v, 10))
    .option("--stdin <text>", "Pass text on stdin (place before <id>)")
    .action((id: string, cmdArg: string[], _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ cwd?: string; timeout?: number; stdin?: string }>();
        const cmd = rawExecCommand(id, cmdArg);
        if (cmd.length === 0) throw new Error('No command given. Try: cap exec <id> python3 -c "print(42)"');
        const r = await client.capsules.exec(id, cmd, {
          cwd: local.cwd,
          timeoutSec: local.timeout,
          stdin: local.stdin,
        });
        printExec(r, local.timeout, id);
      }),
    );

  program
    .command("run <id> <code>")
    .description("Run a snippet of code in a capsule")
    .option("-l, --lang <lang>", "python | node | bash | powershell (Windows)", "bash")
    .option("--timeout <sec>", "Seconds the code may run: default 30, at most 600; past 90 it runs in the background in the capsule and cap waits for it", (v) => parseInt(v, 10))
    .action((id: string, code: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ lang?: any; timeout?: number }>();
        const r = await client.capsules.run(id, code, { lang: local.lang, timeoutSec: local.timeout });
        printExec(r, local.timeout, id);
      }),
    );

  program
    .command("cp <src> <dst>")
    .description("Copy a file to/from a capsule. Use ID:PATH for the remote side.")
    .action((src: string, dst: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const srcRemote = parseRemote(src);
        const dstRemote = parseRemote(dst);
        if (srcRemote && dstRemote) throw new Error("Only one side may be remote (ID:PATH).");
        if (!srcRemote && !dstRemote) throw new Error("One side must be remote (ID:PATH).");
        if (dstRemote) {
          // local -> capsule
          const content = readFileSync(src);
          await client.capsules.writeFile(dstRemote.id, dstRemote.path, new Uint8Array(content));
          success(`Uploaded ${src} → ${dstRemote.id}:${dstRemote.path}`);
        } else if (srcRemote) {
          // capsule -> local
          const res = await client.capsules.readFile(srcRemote.id, srcRemote.path);
          const bytes = Buffer.from(res.contentB64 ?? "", "base64");
          if (dst === "-") process.stdout.write(bytes);
          else {
            writeFileSync(dst, bytes);
            success(`Downloaded ${srcRemote.id}:${srcRemote.path} → ${dst}`);
          }
        }
      }),
    );

  const env = program.command("env").description("Manage capsule environment variables");
  env
    .command("set <id> <KEY=VAL...>")
    .description("Set environment variables in a running capsule")
    .option("--secret", "Mark values as secret")
    .action((id: string, pairs: string[], _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ secret?: boolean }>();
        const vars = parseKeyVals(pairs);
        const r = await client.capsules.setEnv(id, vars, local.secret);
        result(r, () => `✓ Set ${Object.keys(vars).length} variable(s) in ${id}`);
      }),
    );
}

// An exec's answer as cap prints it: the output, the command's exit code as cap's own, and a line when the command
// outlived its timeout (BUG-127). That answer has exit code -1, which read as a silent failure.
function printExec(
  r: { stdout?: string; stderr?: string; exitCode?: number; timedOut?: boolean; outputDir?: unknown },
  timeoutSec?: number,
  id?: string,
): void {
  if (isJsonMode()) {
    out(r);
    return;
  }
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  const note = timedOutNote(r, timeoutSec, id);
  if (note) process.stderr.write(note + "\n");
  if (r.exitCode) process.exitCode = r.exitCode;
}

/** The line cap prints when an exec outlived its timeout, or undefined. */
export function timedOutNote(r: { timedOut?: boolean; outputDir?: unknown }, timeoutSec?: number, id = "<id>"): string | undefined {
  if (!r.timedOut) return undefined;
  const sec = timeoutSec && timeoutSec > 0 ? Math.min(timeoutSec, 600) : 30;
  // Past 90 s the command ran as a background job (BUG-131): its output so far is printed, and the rest goes on.
  if (typeof r.outputDir === "string" && r.outputDir) {
    return (
      `Timed out after ${sec} s: the command is still running in the capsule. Its output so far is above; the rest ` +
      `goes on into ${r.outputDir}/out and ${r.outputDir}/err (cap exec ${id} -- cat ${r.outputDir}/out).`
    );
  }
  const next = sec < 600 ? "Give it longer with --timeout (at most 600), or start" : "Start";
  return (
    `Timed out after ${sec} s: the command is still running in the capsule, and its output is not returned. ` +
    `${next} it in the background and read its log later (${DOCS_URL}/cli).`
  );
}

/**
 * Reconstruct the exec command from the raw process argv, starting after the <id>.
 * This preserves flags inside the command (e.g. `python3 -c "…"`) that commander would
 * otherwise reject as unknown options, and tolerates a `--` separator being kept OR
 * stripped (npm shims on Windows/PowerShell drop it). Falls back to commander's parsed
 * variadic if the id can't be located in argv.
 */
function rawExecCommand(id: string, fallback: string[]): string[] {
  const argv = process.argv.slice(2);
  const idx = argv.indexOf(id);
  if (idx === -1) return (fallback ?? []).filter((t) => t !== "--");
  let rest = argv.slice(idx + 1);
  if (rest[0] === "--") rest = rest.slice(1); // drop an end-of-options marker if present
  return rest;
}

export function parseRemote(s: string): { id: string; path: string } | null {
  // ID:PATH where ID looks like a session id (no leading drive letter like C:\).
  const idx = s.indexOf(":");
  if (idx <= 1) return null; // avoid Windows drive letters "C:\..."
  const id = s.slice(0, idx);
  const path = s.slice(idx + 1);
  // Remote paths are absolute: /home/... on Linux, C:\... or C:/... on Windows.
  if (!path.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(path)) return null;
  return { id, path };
}

async function doLaunch(command: Command): Promise<void> {
  await withClient(command, async (client) => {
    const o = command.opts<{
      template?: string;
      size?: string;
      skill?: string;
      skillVersion?: string;
      region?: string;
      bundle?: string;
      snapshot?: string;
      volume?: string[];
      env?: string[];
      envFile?: string[];
      onStart?: string;
      record?: boolean;
      recordFps?: string;
      receipt?: boolean;
      timezone?: string;
      locale?: string;
      keyboard?: string;
      screen?: string;
      allow?: string[];
      network?: boolean;
      persistent?: boolean;
      idleMinutes?: string;
      wait?: boolean;
    }>();
    if (!o.template && !o.skill) throw new Error("Give --template <id>, or --skill <name> to launch a skill's environment.");
    const egress = egressFromFlags(o.allow, o.network);
    const idleMinutes = idleMinutesFromFlags(o.persistent, o.idleMinutes);
    const opts = {
      template: o.template,
      // A skill's environment has its own size; without a skill the CLI's default is 1c2g.
      size: o.size ?? (o.skill ? undefined : "1c2g"),
      skill: o.skill,
      skillVersion: o.skillVersion ? parseInt(o.skillVersion, 10) : undefined,
      region: o.region,
      bundle: o.bundle,
      snapshot: o.snapshot,
      volumes: o.volume,
      env: envFromFlags(o.envFile, o.env ? parseKeyVals(o.env) : undefined),
      onStart: o.onStart,
      record: o.record,
      recordFps: o.recordFps ? parseInt(o.recordFps, 10) : undefined,
      receipt: o.receipt,
      timezone: o.timezone,
      locale: o.locale,
      keyboard: o.keyboard,
      screen: o.screen as DesktopScreenSize | undefined,
      egress,
      persistent: o.persistent || undefined,
      idleMinutes,
    };
    const c = o.wait ? await client.capsules.launch(opts) : await client.capsules.create(opts);
    result(
      c.data,
      (d: any) =>
        `✓ ${o.wait ? "Capsule ready" : "Capsule launched"}: ${d.sessionId} (${d.status})\n` +
        `  template ${d.templateId}  size ${d.size}  region ${d.region ?? "auto"}` +
        (d.egress ? `\n  ${egressLine(d.egress)}` : "") +
        (d.persistent ? `\n  persistent: sleeps after ${d.idleMinutes ?? 15} idle minutes, wakes on the next call` : "") +
        (d.skill ? `\n  ${skillLine(d.skill)}` : "") +
        (d.recorded ? `\n  recording the screen` : "") +
        (d.receipt ? `\n  taking a receipt of what changes (cap changes ${d.sessionId})` : "") +
        (d.resultUrl ? `\n  result ${d.resultUrl}` : ""),
    );
  });
}

/**
 * The launch's network allowlist from --allow and --no-network: undefined for the default network, an empty list
 * for none. Both together contradict each other.
 */
export function egressFromFlags(allow: string[] | undefined, network: boolean | undefined): { allow: string[] } | undefined {
  if (network === false && allow?.length) throw new Error("Give --allow <dest...> or --no-network, not both.");
  if (network === false) return { allow: [] };
  if (allow?.length) return { allow };
  return undefined;
}

/**
 * --idle-minutes as a number, only with --persistent (the API ignores it otherwise). The API checks the range too;
 * this says it before anything is launched.
 */
export function idleMinutesFromFlags(persistent: boolean | undefined, idle: string | undefined): number | undefined {
  if (idle === undefined) return undefined;
  if (!persistent) throw new Error("--idle-minutes applies only with --persistent.");
  const n = Number(idle);
  if (!Number.isInteger(n) || n < 5 || n > 1440) throw new Error("--idle-minutes takes a whole number from 5 to 1440.");
  return n;
}

/** A capsule's network allowlist, in one line. */
function egressLine(e: { allow?: string[] }): string {
  const allow = e.allow ?? [];
  return allow.length ? `network: only ${allow.join(", ")}` : "network: none";
}

/** How a launch for a skill went, in one line. */
function skillLine(s: any): string {
  const head = `skill ${s.name} version ${s.version}`;
  if (!s.setup) return head;
  if (s.setupResult?.ok) return `${head}: setup ${s.setup} ran in ${((s.setupResult.ms ?? 0) / 1000).toFixed(1)} s`;
  return `${head}: setup ${s.setup} FAILED: ${s.setupResult?.error ?? "no answer"} (the capsule is running)`;
}

async function doList(command: Command): Promise<void> {
  await withClient(command, async (client) => {
    const list = await client.capsules.list();
    result(list, (rows: any[]) =>
      table(rows.map(capsuleRow), ["id", "status", "template", "size", "region", "created"]),
    );
  });
}
