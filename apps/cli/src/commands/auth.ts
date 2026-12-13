import type { Command } from "commander";
import { hostname } from "node:os";
import { loadConfig, saveConfig, clearConfig, configPath, DEFAULT_BASE_URL, type CliConfig, type PendingLogin } from "../config.js";
import {
  passwordGrant,
  promptPassword,
  verifyApiKey,
  classifyAuthFailure,
  apiHost,
  startDeviceLogin,
  pollDeviceLogin,
  type DevicePoll,
  type DeviceStart,
  type KeyCheckFailure,
} from "../auth.js";
import { cliVersion } from "../client.js";
import { openUrl } from "../browser.js";
import { gopts } from "./_shared.js";
import { setJsonMode, isJsonMode, out, success, info, fail, exitWith } from "../output.js";

const USAGE = [
  "Usage:",
  "  cap login                                # paste an API key, or press Enter for browser sign-in",
  "  cap login --api-key cap_live_...         # non-interactive (agents / CI)",
  "  cap login --web                          # sign in with your browser",
  "  cap login --email you@example.com        # email + password (team/billing admin)",
];

/** Print a classified sign-in failure and exit 1 (JSON: {error,status,kind}). */
function failCheck(check: KeyCheckFailure): never {
  if (isJsonMode()) {
    out({ error: check.message, status: check.status, kind: check.kind });
    return exitWith(1);
  }
  return fail(new Error(check.message));
}

/**
 * What to run after a sign-in (BUG-167, third fresh user walk): `cap login` used to end with the team and nothing
 * else, and a real user made a key, used it for the sign-in and never launched. 1c2g runs on every plan.
 */
export const NEXT_AFTER_LOGIN = [
  "Next:",
  "  cap init                                       a Linux desktop to watch, and the skill for your coding agent",
  "  cap launch -t ubuntu-desktop -s 1c2g --wait    or just launch one",
];

/** Verify a key against the API; store it ONLY if the API accepts it. */
async function keyLogin(baseUrl: string, cfg: CliConfig, key: string, teamName?: string, next = true): Promise<void> {
  const check = await verifyApiKey(baseUrl, key, `cap-cli/${cliVersion()}`);
  if (!check.ok) failCheck(check);
  saveConfig({ ...cfg, apiKey: key, baseUrl, token: undefined, refreshToken: undefined, pendingLogin: undefined });
  const teams = check.teams.map((t) => t.name ?? t.id);
  const shown = teamName ?? teams.join(", ");
  if (isJsonMode()) {
    out({ ok: true, auth: "api-key", baseUrl, teams: check.teams, configPath: configPath() });
    return;
  }
  success(`Signed in to ${apiHost(baseUrl)}. API key stored in ${configPath()}`);
  if (shown) info(`  Team: ${shown}`);
  if (next) for (const l of ["", ...NEXT_AFTER_LOGIN]) info(l);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A started browser sign-in for this API that is still good for at least 15 seconds. */
export function freshPendingLogin(cfg: CliConfig, baseUrl: string, now: number): PendingLogin | undefined {
  const p = cfg.pendingLogin;
  if (!p || p.baseUrl !== baseUrl || typeof p.deviceCode !== "string" || !p.deviceCode) return undefined;
  return typeof p.expiresAt === "number" && p.expiresAt - now > 15_000 ? p : undefined;
}

/** The network, clock and file the browser sign-in uses; tests pass fakes. */
export interface WebLoginIO {
  start(baseUrl: string): Promise<DeviceStart>;
  poll(baseUrl: string, deviceCode: string): Promise<DevicePoll>;
  /** Store the API key the approval returned (keyLogin: checked against the API first). */
  finish(baseUrl: string, cfg: CliConfig, approved: { apiKey: string; teamName?: string }, next: boolean): Promise<void>;
  save(cfg: CliConfig): void;
  write(text: string): void;
  open(url: string): boolean;
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realWebLoginIO: WebLoginIO = {
  start: (baseUrl) => startDeviceLogin(baseUrl, { hostname: hostname(), client: `cli/${cliVersion()}` }),
  poll: pollDeviceLogin,
  finish: (baseUrl, cfg, a, next) => keyLogin(baseUrl, cfg, a.apiKey, a.teamName, next),
  save: saveConfig,
  write: (t) => {
    process.stderr.write(t);
  },
  open: openUrl,
  now: () => Date.now(),
  sleep,
};

export interface WebLoginOptions {
  /**
   * false: do not wait for the approval. Used when nobody may be watching the output as it is printed (a coding
   * agent's shell shows it only when the command ends): print the link and code, keep them, and return "pending";
   * the next run picks the same code up. Default true.
   */
  wait?: boolean;
  /** false: no "Next:" lines after the sign-in (cap init goes on by itself). Default true. */
  next?: boolean;
}

/**
 * Browser (device) sign-in: print a link + code, open the browser, poll until approved. A sign-in started earlier
 * and not approved yet (BUG-170 item 6) is picked up again instead of printing a new code.
 */
/** What a run that did not wait for the approval ends with. */
export function pendingMessage(command: string): string {
  return `Not signed in yet: approve the code at the link above, then run \`${command}\` again to finish (a code lasts 10 minutes).`;
}

export async function webLogin(
  baseUrl: string,
  cfg: CliConfig,
  opts: WebLoginOptions = {},
  io: WebLoginIO = realWebLoginIO,
): Promise<"done" | "pending"> {
  const wait = opts.wait !== false;
  const next = opts.next !== false;
  let pending = freshPendingLogin(cfg, baseUrl, io.now());
  const resumed = Boolean(pending);
  if (!pending) {
    const s = await io.start(baseUrl);
    pending = {
      baseUrl,
      deviceCode: s.deviceCode,
      userCode: s.userCode,
      verificationUrl: s.verificationUrl,
      expiresAt: io.now() + s.expiresIn * 1000,
      interval: s.interval,
    };
  }
  // Kept on disk so a run that is stopped (or does not wait) is not lost: the next one waits for the same code.
  cfg = { ...cfg, pendingLogin: pending };
  io.save(cfg);
  const dropPending = () => {
    cfg = { ...cfg, pendingLogin: undefined };
    io.save(cfg);
  };

  // Written straight to stderr so the link is visible even with --json.
  io.write(
    resumed
      ? `Still waiting for this sign-in from an earlier run. Open the link if you have not yet, sign in or create a free account, and approve it:\n\n  ${pending.verificationUrl}\n\n`
      : `Open this link in your browser, sign in or create a free account, and approve this terminal:\n\n  ${pending.verificationUrl}\n\n`,
  );
  io.write(`Your code: ${pending.userCode}\n\n`);
  if (!resumed && io.open(pending.verificationUrl)) io.write("(trying to open your default browser)\n");

  if (!wait) {
    const p = await io.poll(baseUrl, pending.deviceCode);
    if (p.status === "approved") {
      dropPending();
      await io.finish(baseUrl, cfg, p, next);
      return "done";
    }
    if (p.status === "expired") {
      dropPending();
      throw new Error("The sign-in code expired before it was approved. Run the command again for a new one.");
    }
    return "pending";
  }

  io.write("Waiting for approval...\n");
  let intervalMs = Math.max(1, pending.interval) * 1000;
  while (io.now() < pending.expiresAt) {
    await io.sleep(intervalMs);
    const p = await io.poll(baseUrl, pending.deviceCode);
    if (p.status === "approved") {
      dropPending();
      await io.finish(baseUrl, cfg, p, next);
      return "done";
    }
    if (p.status === "expired") {
      dropPending();
      throw new Error("The sign-in code expired before it was approved. Run `cap login --web` again.");
    }
    if (p.status === "slow_down") intervalMs += 2000;
  }
  dropPending();
  throw new Error("Timed out waiting for the browser approval. Run `cap login --web` again.");
}

export function registerAuth(program: Command): void {
  program
    .command("login")
    .description("Sign in: paste an API key, use your browser, or use email + password")
    .option("--api-key <key>", "Store an API key (recommended for agents/CI)")
    .option("--web", "Sign in with your browser (creates an API key for this machine)")
    .option("--email <email>", "Log in interactively as a user (for team/billing admin)")
    .option("--base-url <url>", "API base URL")
    .action(async (_opts, command: Command) => {
      const g = gopts(command);
      setJsonMode(Boolean(g.json));
      const local = command.opts<{ apiKey?: string; web?: boolean; email?: string; baseUrl?: string }>();
      const baseUrl = local.baseUrl || g.baseUrl || DEFAULT_BASE_URL;
      const cfg = loadConfig();
      try {
        if (local.email) {
          const password = await promptPassword(`Password for ${local.email}: `);
          const tokens = await passwordGrant(baseUrl, local.email, password);
          saveConfig({
            ...cfg,
            email: local.email,
            token: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            baseUrl,
            apiKey: undefined,
          });
          success(`Logged in as ${local.email}. Token stored in ${configPath()}`);
          return;
        }
        if (local.web) {
          // With no terminal to show the link as it is printed (a coding agent's shell), do not wait: print the
          // link and code and let the next `cap login --web` finish (BUG-170 item 6).
          const done = await webLogin(baseUrl, cfg, { wait: Boolean(process.stderr.isTTY) });
          if (done === "pending") throw new Error(pendingMessage("cap login --web"));
          return;
        }
        let key = (local.apiKey || g.apiKey || "").trim();
        if (!key) {
          key = (
            await promptPassword(
              "Paste an API key (starts with the prefix your dashboard shows), or press Enter to sign in with your browser: ",
            )
          ).trim();
          if (!key) {
            if (!process.stdin.isTTY) {
              // Nothing pasted and no terminal to open a browser from (CI, a script).
              for (const l of USAGE) info(l);
              return exitWith(2);
            }
            await webLogin(baseUrl, cfg);
            return;
          }
        }
        await keyLogin(baseUrl, cfg, key);
      } catch (err) {
        fail(err);
      }
    });

  program
    .command("configure")
    .description("Set CLI defaults (base URL, team) without changing credentials")
    .option("--base-url <url>", "Default API base URL")
    .option("--team <id>", "Default team id")
    .action((_opts, command: Command) => {
      const local = command.opts<{ baseUrl?: string; team?: string }>();
      const cfg = loadConfig();
      if (local.baseUrl) cfg.baseUrl = local.baseUrl;
      if (local.team) cfg.teamId = local.team;
      saveConfig(cfg);
      success(`Saved defaults to ${configPath()}`);
    });

  program
    .command("whoami")
    .description("Show the current credential, base URL, and teams (exit 1 when not signed in)")
    .action(async (_opts, command: Command) => {
      const g = gopts(command);
      setJsonMode(Boolean(g.json));
      const cfg = loadConfig();
      const baseUrl = g.baseUrl || process.env.CAPSULATE_BASE_URL || cfg.baseUrl || DEFAULT_BASE_URL;
      const host = apiHost(baseUrl);
      const apiKey = g.apiKey || process.env.CAPSULATE_API_KEY || cfg.apiKey;
      const token = g.token || process.env.CAPSULATE_TOKEN || cfg.token;
      const authKind = apiKey ? "api-key" : token ? "token" : "none";

      const notOk = (kind: string, status: number, message: string): never => {
        if (isJsonMode()) {
          out({ auth: authKind, baseUrl, email: cfg.email, signedIn: false, kind, status, error: message });
        } else {
          process.stderr.write(message + "\n");
        }
        return exitWith(1);
      };

      if (authKind === "none") {
        notOk("not-signed-in", 0, "Not signed in. Run `cap login` to paste an API key or sign in with your browser.");
      }
      try {
        const { resolveClient } = await import("../client.js");
        const { client } = await resolveClient(g);
        const teams = await client.teams.list();
        const d = { auth: authKind, baseUrl, email: cfg.email, signedIn: true, teams };
        if (isJsonMode()) {
          out(d);
          return;
        }
        process.stdout.write(
          `Auth:     ${d.auth}\n` +
            `Base URL: ${d.baseUrl}\n` +
            (d.email ? `Email:    ${d.email}\n` : "") +
            `Teams:    ${(teams as any[]).map((t) => `${t.name ?? t.id} (${t.id})`).join(", ") || "(none)"}\n`,
        );
      } catch (err) {
        const c = classifyAuthFailure(err, host, authKind === "api-key" ? "Your stored API key" : "Your stored token");
        if (c.kind === "rejected") {
          notOk(
            "rejected",
            c.status,
            `Your stored ${authKind === "api-key" ? "API key" : "token"} was rejected by ${host} (${c.status}). Run \`cap login\` to sign in again.`,
          );
        }
        if (c.kind === "unreachable") notOk("unreachable", 0, c.message);
        notOk("error", c.status, c.message);
      }
    });

  program
    .command("logout")
    .description("Remove stored credentials")
    .action(() => {
      clearConfig();
      success("Logged out (credentials cleared).");
    });
}
