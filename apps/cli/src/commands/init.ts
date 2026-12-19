// FEAT-42: `cap init` (or `npx @capsulate/cli@latest init`), from nothing to a Linux desktop a person is watching,
// in one command and under two minutes:
//   1. sign in: a stored credential that works is kept; otherwise the browser sign-in of `cap login --web`, whose
//      page also creates a free account (--invite <link> opens an invite first, for a person who has one);
//      with no terminal (a coding agent's shell) it prints the link and code and stops, and the next run finishes;
//   2. offer the Capsulate skill to the coding agents on this machine (agentSkill.ts), only after a yes;
//   3. launch a Linux desktop (2c4g, or 1c2g when the account is on the free tier);
//   4. print a watch-only link to its screen and open it in the browser.
// Every step says what it does before it does it. --json prints one result object at the end.

import type { Command } from "commander";
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { CapsulateError } from "@capsulate/sdk";
import { loadConfig, DEFAULT_BASE_URL } from "../config.js";
import { resolveClient } from "../client.js";
import { apiHost } from "../auth.js";
import { openUrl, safeWebUrl } from "../browser.js";
import { gopts } from "./_shared.js";
import { webLogin, pendingMessage } from "./auth.js";
import { setJsonMode, isJsonMode, out, fail } from "../output.js";
import {
  readBundledSkill,
  realSkillFs,
  skillState,
  skillTargets,
  installSkill,
  type SkillFs,
  type SkillTarget,
} from "../agentSkill.js";

export const INIT_TEMPLATE = "ubuntu-desktop";
export const INIT_SIZE = "2c4g";
export const FREE_SIZE = "1c2g";
export const WATCH_TTL_MINUTES = 60;

/** The parts of the SDK client init uses; tests pass a fake. */
export interface InitClient {
  teams: { list(): Promise<Array<{ id: string; name?: string }>> };
  capsules: {
    launch(opts: { template: string; size: string }): Promise<{ id: string; data: { templateId?: string; size?: string } }>;
    consoleLink(id: string, opts: { mode: "view"; ttlSec: number }): Promise<{ url: string; expiresAt: string }>;
  };
}

export interface InitOptions {
  yes?: boolean;
  /** false with --no-skill */
  skill?: boolean;
  skillsDir?: string[];
  /** false with --no-launch */
  launch?: boolean;
  template?: string;
  size?: string;
  ttl?: number;
  /** false with --no-open */
  open?: boolean;
  invite?: string;
}

export interface InitDeps {
  /** A client from the stored credential, or null when there is none or the API rejects it. */
  signedInClient(): Promise<{ client: InitClient; team?: string } | null>;
  /**
   * The browser sign-in; afterwards signedInClient() finds the new key. With wait false it does not wait for the
   * approval: "pending" means the link and code were printed and kept for the next run.
   */
  webSignIn(wait: boolean): Promise<"done" | "pending">;
  /** Ask a yes/no question; only called when interactive. */
  ask(question: string, defaultYes: boolean): Promise<boolean>;
  /** Wait for Enter; only called when interactive. */
  pause(message: string): Promise<void>;
  interactive: boolean;
  /** Whether what init prints is seen as it is printed (stderr is a terminal); false in a coding agent's shell. */
  liveOutput: boolean;
  home: string;
  fs: SkillFs;
  skillContent(): string;
  open(url: string): boolean;
  /** One line for the person (stderr). */
  say(line: string): void;
  now(): number;
}

export interface InitResult {
  signedIn: boolean;
  team?: string;
  skill: { installed: string[]; unchanged: string[]; skipped: boolean; reason?: string };
  capsule?: { id: string; template: string; size: string };
  watch?: { url: string; expiresAt: string; opened: boolean };
  seconds: number;
}

/** An invite link must be an https (or local http) link to an invite page: /i/<token>. */
export function inviteUrl(link: string): string | null {
  const href = safeWebUrl(link.trim());
  if (!href) return null;
  const u = new URL(href);
  return /^\/i\/[^/]+\/?$/.test(u.pathname) ? href : null;
}

/** The free tier refuses 2c4g with "size ... is not part of the free tier" (orchestrator tier.go). */
export function isFreeTierSizeRefusal(err: unknown): boolean {
  return err instanceof CapsulateError && err.status === 403 && /not part of the free tier/i.test(err.message);
}

function teamName(teams: Array<{ id: string; name?: string }>): string | undefined {
  return teams.map((t) => t.name ?? t.id).join(", ") || undefined;
}

/** What to tell the person after a launch was refused, beside the API's own message. */
export function launchAdvice(err: unknown): string {
  if (!(err instanceof CapsulateError)) return "";
  if (err.status === 402) {
    // BUG-187: a new account's free credits may be waiting, not spent.
    if (/email confirmation/i.test(err.message)) {
      return "Your free credits arrive when you confirm your email: open the link we sent at sign-up, then run `cap init` again.";
    }
    if (/held for review/i.test(err.message)) {
      return "Your free credits are waiting for a quick review: write to hello@capsulate.dev, or buy a pack under Settings, Billing.";
    }
    return "Your credits are spent: buy a pack in the dashboard under Settings, Billing.";
  }
  if (err.status === 403 && /concurrent capsule limit/i.test(err.message)) {
    return "Your plan runs one capsule at a time: `cap ls`, then `cap capsule destroy <id>`, then `cap init` again.";
  }
  if (err.status === 503 || err.status === 429) return "The node is full right now: try again in a minute.";
  return "";
}

export async function runInit(o: InitOptions, d: InitDeps): Promise<InitResult> {
  const start = d.now();
  const res: InitResult = { signedIn: false, skill: { installed: [], unchanged: [], skipped: false }, seconds: 0 };

  // 1. Sign in.
  d.say("1/4  Sign in");
  let session = await d.signedInClient();
  if (session) {
    d.say(`     Already signed in${session.team ? ` (team ${session.team})` : ""}.`);
  } else {
    if (!o.invite) {
      // BUG-165: sign-up is open to everyone since 2026-12-11 (P-029); this line said "invite-only" until 0.8.2.
      d.say("     No account yet? The page that opens creates a free one, with free credits once you confirm your email.");
    } else {
      const url = inviteUrl(o.invite);
      if (!url) throw new Error("--invite takes the invite link you received, like https://app.capsulate.dev/i/<code>.");
      d.say(`     Opening your invite: ${url}`);
      if (!d.open(url)) d.say("     (could not open a browser; open the link above)");
      if (d.interactive) await d.pause("     Create your account there, then press Enter here to sign in.");
    }
    if ((await d.webSignIn(d.liveOutput)) === "pending") throw new Error(pendingMessage("cap init"));
    session = await d.signedInClient();
    if (!session) throw new Error(
        "The sign-in finished but the API does not accept the key in use. Run `cap whoami` to see why (a CAPSULATE_API_KEY in the environment wins over the stored key).",
      );
  }
  res.signedIn = true;
  res.team = session.team;

  // 2. The skill for coding agents.
  d.say("2/4  The Capsulate skill for your coding agent");
  if (o.skill === false) {
    res.skill = { installed: [], unchanged: [], skipped: true, reason: "--no-skill" };
    d.say("     Skipped (--no-skill).");
  } else {
    const content = d.skillContent();
    const targets = skillTargets(d.home, (p) => d.fs.exists(p), o.skillsDir ?? []);
    const todo = targets.filter((t) => skillState(t, content, d.fs) !== "same");
    res.skill.unchanged = targets.filter((t) => !todo.includes(t)).map((t) => t.file);
    if (!todo.length) {
      d.say("     Already installed and up to date.");
    } else {
      d.say("     It teaches Claude Code, Codex and other agents to use capsules through this CLI. It would write:");
      for (const t of todo) d.say(`       ${t.file}  (${t.agent}${skillState(t, content, d.fs) === "different" ? ", replacing the one there" : ""})`);
      let yes = Boolean(o.yes);
      if (!yes && d.interactive) yes = await d.ask("     Install it?", true);
      if (!yes) {
        res.skill.skipped = true;
        res.skill.reason = d.interactive ? "declined" : "no terminal to ask; run `cap init --yes`";
        d.say(d.interactive ? "     Not installed." : "     Not installed: there is no terminal to ask. `cap init --yes` installs it.");
      } else {
        for (const t of todo as SkillTarget[]) {
          installSkill(t, content, d.fs);
          res.skill.installed.push(t.file);
        }
        d.say(`     Installed in ${todo.length} folder${todo.length === 1 ? "" : "s"}. Restart your agent if it is running.`);
      }
    }
  }

  // 3. A Linux desktop.
  if (o.launch === false) {
    d.say("3/4  Launch: skipped (--no-launch).");
    res.seconds = Math.round((d.now() - start) / 100) / 10;
    return res;
  }
  const template = o.template || INIT_TEMPLATE;
  let size = o.size || INIT_SIZE;
  d.say(`3/4  Launch a Linux desktop (${template}, ${size}); billed per second while it runs`);
  let capsule: Awaited<ReturnType<InitClient["capsules"]["launch"]>>;
  const launchStart = d.now();
  try {
    try {
      capsule = await session.client.capsules.launch({ template, size });
    } catch (err) {
      if (o.size || !isFreeTierSizeRefusal(err)) throw err;
      size = FREE_SIZE;
      d.say(`     Free accounts run up to ${FREE_SIZE}; launching that instead (a purchase unlocks ${INIT_SIZE}).`);
      capsule = await session.client.capsules.launch({ template, size });
    }
  } catch (err) {
    const advice = launchAdvice(err);
    if (advice) d.say(`     ${advice}`);
    throw err;
  }
  res.capsule = { id: capsule.id, template: capsule.data.templateId ?? template, size: capsule.data.size ?? size };
  d.say(`     Ready: ${capsule.id} in ${((d.now() - launchStart) / 1000).toFixed(1)} s.`);

  // 4. Watch it.
  d.say("4/4  Watch it");
  const ttl = o.ttl ?? WATCH_TTL_MINUTES;
  const link = await session.client.capsules.consoleLink(capsule.id, { mode: "view", ttlSec: ttl * 60 });
  const opened = o.open === false ? false : d.open(link.url);
  res.watch = { url: link.url, expiresAt: link.expiresAt, opened };
  d.say(`     ${link.url}`);
  d.say(`     Watch-only, for ${ttl} minutes${opened ? "; opened in your browser" : ""}. Anyone with the link can watch: treat it as a password.`);
  res.seconds = Math.round((d.now() - start) / 100) / 10;
  d.say("");
  d.say(`Done in ${res.seconds} s. Next:`);
  d.say(`  Ask your coding agent: "Use Capsulate capsule ${capsule.id} to ..." (it runs cap commands for you).`);
  d.say(`  cap exec ${capsule.id} -- uname -a          run a command`);
  d.say(`  cap live ${capsule.id}                      take the screen yourself`);
  d.say(`  cap capsule destroy ${capsule.id}           stop it (and its billing) when you are done`);
  return res;
}

export function registerInit(program: Command): void {
  program
    .command("init")
    .description("Set up in one go: sign in, add the Capsulate skill to your coding agent, launch a Linux desktop and watch it")
    .option("-y, --yes", "Answer yes to every question (install the skill without asking)")
    .option("--no-skill", "Do not offer the skill for coding agents")
    .option("--skills-dir <dir...>", "Also install the skill into these skills folders")
    .option("--no-launch", "Sign in and install the skill only")
    .option("-t, --template <id>", `Template to launch (default ${INIT_TEMPLATE})`)
    .option("-s, --size <size>", `Size to launch (default ${INIT_SIZE}, ${FREE_SIZE} on a free account)`)
    .option("--ttl <minutes>", `How long the watch link lasts (default ${WATCH_TTL_MINUTES}, max 1440)`, (v) => parseInt(v, 10))
    .option("--no-open", "Print the watch link without opening a browser")
    .option("--invite <link>", "Your invite link: opened first, so the account exists before the sign-in")
    .action(async (_o, command: Command) => {
      const g = gopts(command);
      setJsonMode(Boolean(g.json));
      const o = command.opts<InitOptions>();
      try {
        if (o.ttl !== undefined && (!Number.isInteger(o.ttl) || o.ttl < 1 || o.ttl > 1440)) {
          throw new Error("--ttl takes a whole number of minutes from 1 to 1440.");
        }
        const interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY) && !isJsonMode();
        const baseUrl = g.baseUrl || process.env.CAPSULATE_BASE_URL || loadConfig().baseUrl || DEFAULT_BASE_URL;
        const ask = async (q: string, defaultYes: boolean): Promise<boolean> => {
          const rl = createInterface({ input: process.stdin, output: process.stderr });
          try {
            const a = (await rl.question(`${q} ${defaultYes ? "[Y/n]" : "[y/N]"} `)).trim().toLowerCase();
            return a === "" ? defaultYes : a === "y" || a === "yes";
          } finally {
            rl.close();
          }
        };
        const deps: InitDeps = {
          signedInClient: async () => {
            try {
              const { client } = await resolveClient(g);
              const teams = await client.teams.list();
              return { client: client as unknown as InitClient, team: teamName(Array.isArray(teams) ? teams : []) };
            } catch (err) {
              // No credential, or one the API rejects: sign in again. Anything else (the API is unreachable) is an
              // error a new sign-in would not fix.
              if (err instanceof CapsulateError && err.status !== 401 && err.status !== 403) throw err;
              if (err instanceof CapsulateError) process.stderr.write(`     Your stored credential was rejected by ${apiHost(baseUrl)}.\n`);
              return null;
            }
          },
          webSignIn: (wait) => webLogin(baseUrl, loadConfig(), { wait, next: false }),
          ask,
          pause: async (m) => {
            const rl = createInterface({ input: process.stdin, output: process.stderr });
            try {
              await rl.question(`${m} `);
            } finally {
              rl.close();
            }
          },
          interactive,
          liveOutput: Boolean(process.stderr.isTTY),
          home: homedir(),
          fs: realSkillFs,
          skillContent: readBundledSkill,
          open: openUrl,
          say: (line) => {
            process.stderr.write(line + "\n");
          },
          now: () => Date.now(),
        };
        const res = await runInit(o, deps);
        if (isJsonMode()) out(res);
      } catch (err) {
        fail(err);
      }
    });
}
