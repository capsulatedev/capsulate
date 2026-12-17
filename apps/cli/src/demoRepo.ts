// FEAT-105 part 2: "demo this repo" in one command. Installs a public repository on a fresh desktop capsule, makes
// the app start on boot, checks that it answers, saves the capsule as a template (a snapshot) and makes a demo link
// that restores it for every visitor, with the app open in the visitor's browser. Built only from public API calls
// (launch, exec, snapshot, destroy, demo create), so it needs no server change.

/** The few client calls this flow makes, so a test can stand in for the API. */
export interface DemoRepoClient {
  capsules: {
    launch(opts: { template: string; size?: string; waitFor?: "exec" | "ssh" }): Promise<{ id: string }>;
    exec(
      sessionId: string,
      cmd: string[],
      opts?: { timeoutSec?: number },
    ): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut?: boolean }>;
    checkpoint(sessionId: string, opts?: { name?: string }): Promise<{ id: string }>;
    destroy(sessionId: string): Promise<void>;
  };
  demos: {
    create(opts: {
      name: string;
      snapshotId: string;
      startUrl?: string;
      size?: string;
      ttlMinutes?: number;
      maxConcurrent?: number;
      permission?: "interactive" | "read-only";
      requireEmail?: boolean;
      record?: boolean;
    }): Promise<{ id: string }>;
    url(id: string): string;
  };
}

export interface DemoRepoOptions {
  repo: string;
  ref?: string;
  name?: string;
  template?: string;
  size?: string;
  /** One-time install, run as root in the repository folder. */
  setup?: string;
  /** The app's long-running command, kept running from boot by a service. */
  run?: string;
  startUrl?: string;
  ttlMinutes?: number;
  maxConcurrent?: number;
  permission?: "interactive" | "read-only";
  requireEmail?: boolean;
  record?: boolean;
  /** Keep the build capsule (to look at it) instead of destroying it after the snapshot. */
  keep?: boolean;
  /** Seconds to wait for the start URL to answer before the snapshot. */
  waitSec?: number;
}

export interface DemoRepoResult {
  demoId: string;
  url: string;
  snapshotId: string;
  buildCapsuleId: string;
  kept: boolean;
  mode: "compose" | "custom";
}

export const DEMO_APP_DIR = "/opt/capsulate-demo/app";
const RUN_SCRIPT = "/opt/capsulate-demo/run.sh";
const UNIT = "capsulate-demo-app";
/** The longest one install step may run (the API's exec limit). */
export const SETUP_TIMEOUT_SEC = 600;
const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"];

/** Quotes a value for a POSIX shell, so nothing in it is ever read as shell syntax. */
export function shq(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** A file written through base64, so its text needs no quoting at all. */
function writeFile(path: string, text: string, mode = "644"): string {
  const b64 = Buffer.from(text, "utf8").toString("base64");
  return `mkdir -p ${shq(path.replace(/\/[^/]*$/, ""))} && printf %s ${shq(b64)} | base64 -d > ${shq(path)} && chmod ${mode} ${shq(path)}`;
}

/**
 * Checks the repository address. Only a public https address: the clone, its .git folder included, is copied into
 * every visitor's capsule, so a token or password in the address would be handed to each visitor.
 */
export function checkRepoUrl(repo: string): string {
  let u: URL;
  try {
    u = new URL(repo.trim());
  } catch {
    throw new Error(`Not a repository address: ${repo} (give an https address, e.g. https://github.com/you/app)`);
  }
  if (u.protocol !== "https:") throw new Error("Give the repository's https address (a public repository)");
  if (u.username || u.password) {
    throw new Error(
      "The repository address carries a sign-in. The clone is copied into every visitor's capsule, so only a public repository works here",
    );
  }
  return u.toString();
}

export function checkStartUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error(`--start-url must be a full address, e.g. http://localhost:8080 (got ${url})`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("--start-url must be an http or https address");
  return u.toString();
}

/** The name a link gets from its repository when none is given: the last part of the address. */
export function repoName(repo: string): string {
  const last = new URL(repo).pathname.replace(/\/+$/, "").split("/").pop() || "app";
  return last.replace(/\.git$/, "") || "app";
}

export function cloneScript(repo: string, ref?: string): string {
  return [
    "set -e",
    "export DEBIAN_FRONTEND=noninteractive",
    "command -v git >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq git >/dev/null; }",
    `rm -rf ${shq(DEMO_APP_DIR)}`,
    `mkdir -p ${shq(DEMO_APP_DIR.replace(/\/app$/, ""))}`,
    `git clone --depth 1 ${ref ? `--branch ${shq(ref)} ` : ""}-- ${shq(repo)} ${shq(DEMO_APP_DIR)}`,
    `cd ${shq(DEMO_APP_DIR)}`,
    `for f in ${COMPOSE_FILES.join(" ")}; do [ -f "$f" ] && { echo "compose:$f"; exit 0; }; done`,
    "echo compose:none",
  ].join("\n");
}

/** Docker from Ubuntu's own packages when they are there, else Docker's installer; then the app's containers. */
export function composeSetupScript(): string {
  return [
    "set -e",
    "export DEBIAN_FRONTEND=noninteractive",
    "if ! docker compose version >/dev/null 2>&1; then",
    "  apt-get update -qq",
    "  apt-get install -y -qq docker.io docker-compose-v2 >/dev/null 2>&1 || true",
    "  docker compose version >/dev/null 2>&1 || { curl -fsSL https://get.docker.com | sh; }",
    "fi",
    "systemctl enable --now docker >/dev/null 2>&1 || true",
    `cd ${shq(DEMO_APP_DIR)}`,
    "docker compose up -d --build",
  ].join("\n");
}

export function composeUnit(): string {
  return [
    "[Unit]",
    "Description=Capsulate demo app (docker compose)",
    "After=docker.service network-online.target",
    "Wants=docker.service network-online.target",
    "",
    "[Service]",
    "Type=oneshot",
    "RemainAfterExit=yes",
    `WorkingDirectory=${DEMO_APP_DIR}`,
    "ExecStart=/usr/bin/docker compose up -d",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}

export function runUnit(): string {
  return [
    "[Unit]",
    "Description=Capsulate demo app",
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${DEMO_APP_DIR}`,
    `ExecStart=/bin/bash ${RUN_SCRIPT}`,
    "Restart=always",
    "RestartSec=3",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}

/** Installs the boot service: for compose its `up -d`, otherwise the app's own command, kept running. */
export function serviceScript(mode: "compose" | "custom", run?: string): string {
  const lines = ["set -e"];
  if (run) lines.push(writeFile(RUN_SCRIPT, `#!/bin/bash\ncd ${shq(DEMO_APP_DIR)}\n${run}\n`, "755"));
  lines.push(writeFile(`/etc/systemd/system/${UNIT}.service`, run ? runUnit() : composeUnit()));
  lines.push("systemctl daemon-reload", `systemctl enable ${UNIT} >/dev/null 2>&1`);
  // A compose app is already up from its setup; a run command starts now.
  lines.push(mode === "compose" && !run ? `systemctl start ${UNIT}` : `systemctl restart ${UNIT}`);
  return lines.join("\n");
}

/** Waits inside the capsule for the start URL to answer (any HTTP answer counts: the app is up). */
export function waitScript(url: string, waitSec: number): string {
  const tries = Math.max(1, Math.ceil(waitSec / 5));
  return [
    `u=${shq(url)}`,
    `for i in $(seq 1 ${tries}); do`,
    '  if command -v curl >/dev/null 2>&1; then curl -s -o /dev/null --max-time 5 "$u" && exit 0;',
    `  else python3 -c 'import sys,urllib.request,urllib.error\ntry: urllib.request.urlopen(sys.argv[1], timeout=5)\nexcept urllib.error.HTTPError: pass' "$u" && exit 0; fi`,
    "  sleep 5",
    "done",
    `systemctl --no-pager status ${UNIT} 2>&1 | tail -n 15`,
    `(cd ${shq(DEMO_APP_DIR)} && docker compose ps 2>/dev/null) || true`,
    `journalctl -u ${UNIT} -n 30 --no-pager 2>/dev/null || true`,
    "exit 1",
  ].join("\n");
}

const asRoot = (script: string) => ["sudo", "-n", "bash", "-c", script];

function tail(s: string, n = 20): string {
  return s.trim().split("\n").slice(-n).join("\n");
}

/** Runs the whole flow. `log` gets one line per step. The build capsule is destroyed on success and on failure,
 *  unless `keep` is set. */
export async function demoFromRepo(
  client: DemoRepoClient,
  o: DemoRepoOptions,
  log: (line: string) => void = () => undefined,
): Promise<DemoRepoResult> {
  const repo = checkRepoUrl(o.repo);
  const startUrl = checkStartUrl(o.startUrl);
  const template = o.template || "ubuntu-22.04-desktop";
  if (startUrl && !/desktop/i.test(template)) throw new Error("--start-url needs a desktop template: the visitor sees it in its browser");
  const name = o.name || repoName(repo);
  const waitSec = o.waitSec ?? 180;
  if (!Number.isInteger(waitSec) || waitSec < 10 || waitSec > 480) throw new Error("--ready-timeout is a whole number of seconds from 10 to 480");

  log(`Launching a ${template} capsule to install ${repo} ...`);
  const capsule = await client.capsules.launch({ template, size: o.size || "1c2g", waitFor: "exec" });
  const id = capsule.id;
  let snapshotId = "";
  try {
    const step = async (what: string, script: string, timeoutSec: number) => {
      const r = await client.capsules.exec(id, asRoot(script), { timeoutSec });
      if (r.exitCode !== 0 || r.timedOut) {
        const why = r.timedOut ? `did not finish in ${timeoutSec} s` : `exit code ${r.exitCode}`;
        throw new Error(`${what} failed (${why}):\n${tail(r.stderr || r.stdout)}`);
      }
      return r;
    };

    log("Cloning the repository ...");
    const cloned = await step("Cloning the repository", cloneScript(repo, o.ref), 300);
    const composeFile = /compose:(\S+)/.exec(cloned.stdout)?.[1] ?? "none";
    const mode: "compose" | "custom" = !o.setup && !o.run && composeFile !== "none" ? "compose" : "custom";
    if (mode === "custom" && !o.setup && !o.run) {
      throw new Error("The repository has no compose file: give --setup (install once) and --run (the app's command)");
    }

    if (mode === "compose") {
      log(`Starting it with docker compose (${composeFile}) ...`);
      await step("docker compose up", composeSetupScript(), SETUP_TIMEOUT_SEC);
    } else if (o.setup) {
      log("Running --setup ...");
      await step("--setup", `set -e\ncd ${shq(DEMO_APP_DIR)}\n${o.setup}`, SETUP_TIMEOUT_SEC);
    }
    if (mode === "compose" || o.run) {
      log("Making the app start on boot ...");
      await step("The boot service", serviceScript(mode, o.run), 60);
    }

    if (startUrl) {
      log(`Waiting for ${startUrl} to answer ...`);
      const r = await client.capsules.exec(id, asRoot(waitScript(startUrl, waitSec)), { timeoutSec: waitSec + 60 });
      if (r.exitCode !== 0 || r.timedOut) {
        throw new Error(`${startUrl} did not answer within ${waitSec} s. The app's service:\n${tail(r.stdout + "\n" + r.stderr, 40)}`);
      }
    }

    log("Saving the capsule as a template ...");
    await step("sync", "sync", 60);
    snapshotId = (await client.capsules.checkpoint(id, { name: `demo: ${name}` })).id;

    log("Making the demo link ...");
    const demo = await client.demos.create({
      name,
      snapshotId,
      startUrl,
      size: o.size || "1c2g",
      ttlMinutes: o.ttlMinutes ?? 30,
      maxConcurrent: o.maxConcurrent ?? 1,
      permission: o.permission ?? "interactive",
      requireEmail: o.requireEmail ?? false,
      record: o.record ?? false,
    });
    return { demoId: demo.id, url: client.demos.url(demo.id), snapshotId, buildCapsuleId: id, kept: !!o.keep, mode };
  } catch (err) {
    if (snapshotId) {
      const e = err instanceof Error ? err : new Error(String(err));
      e.message += `\nThe saved template ${snapshotId} is kept: cap demo create ${shq(name)} --snapshot ${snapshotId}${startUrl ? ` --start-url ${startUrl}` : ""}`;
    }
    throw err;
  } finally {
    if (o.keep) log(`Kept the build capsule ${id} (cap destroy ${id} when done).`);
    else await client.capsules.destroy(id).catch(() => log(`Could not destroy the build capsule ${id}; run cap destroy ${id}`));
  }
}
