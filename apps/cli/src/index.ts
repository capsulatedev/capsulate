#!/usr/bin/env node
// cap — the Capsulate CLI. Launch and drive cloud sandboxes (capsules) from your
// terminal, with full parity to the dashboard and API.
//
//   cap init                       sign in, offer the skill to coding agents, launch and watch a desktop
//   cap login --api-key cap_live_...
//   cap launch -t ubuntu-22.04-headless -s 1c2g --wait
//   cap exec <id> -- python3 -c "print(42)"
//   cap shot <id> -o frame.png
//
// All credentials, base URL, and team can be set via `cap login`/`cap configure`,
// the CAPSULATE_* env vars, or the global flags below.

import { Command } from "commander";
import { cliVersion } from "./client.js";
import { loadConfig, DEFAULT_BASE_URL } from "./config.js";
import { maybeNotifyUpdate } from "./versionNotice.js";
import { ExitError, setShowSecrets } from "./output.js";
import { registerAuth } from "./commands/auth.js";
import { registerCapsules } from "./commands/capsules.js";
import { registerComputerUse } from "./commands/computeruse.js";
import { registerBrowser } from "./commands/browser.js";
import { registerActions } from "./commands/actions.js";
import { registerToolset } from "./commands/toolset.js";
import { registerExtras } from "./commands/extras.js";
import { registerVolumes } from "./commands/volumes.js";
import { registerCatalog } from "./commands/catalog.js";
import { registerAccount } from "./commands/account.js";
import { registerDemos } from "./commands/demos.js";
import { registerLive } from "./commands/live.js"; // Phase LCU — live computer use
import { registerSkills } from "./commands/skills.js"; // Phase SK — skills
import { registerInbox, registerRuns, registerTask } from "./commands/runs.js"; // Phase SK — runs of skills, the inbox; FEAT-140 tasks
import { registerLessons } from "./commands/lessons.js"; // Phase SK — lessons
import { registerInit } from "./commands/init.js"; // FEAT-42: zero to a watched desktop
import { registerWebhooks } from "./commands/webhooks.js"; // FEAT-91: the team's webhooks

const program = new Command();

program
  .name("cap")
  .description("Capsulate CLI: isolated cloud computers for AI agents and developers")
  .version(cliVersion(), "-v, --version")
  .option("--json", "Output raw JSON (for scripting)")
  .option("--api-key <key>", "API key (overrides config/env)")
  .option("--token <jwt>", "Access token (overrides config/env)")
  .option("--base-url <url>", "API base URL (overrides config/env)")
  .option("--team <id>", "Team id (overrides config/env)")
  .option("--show-secrets", "Print a capsule's SSH private key and desktop password (hidden by default: output ends up in logs)")
  .configureHelp({ sortSubcommands: true })
  .hook("preAction", (_program, action) => setShowSecrets(Boolean(action.optsWithGlobals().showSecrets)));

registerInit(program);
registerAuth(program);
registerCapsules(program);
registerComputerUse(program);
registerBrowser(program);
registerActions(program);
registerToolset(program);
registerExtras(program);
registerVolumes(program);
registerCatalog(program);
registerAccount(program);
registerDemos(program);
registerLive(program);
registerSkills(program);
registerRuns(program);
registerTask(program);
registerInbox(program);
registerLessons(program);
registerWebhooks(program);

program.addHelpText(
  "after",
  `
Examples:
  $ cap init                               # sign in, add the skill to your coding agent, watch a desktop
  $ cap login --api-key cap_live_xxx
  $ cap launch -t ubuntu-22.04-headless -s 1c2g --wait
  $ cap exec sess-abc ls -la /workspace
  $ cap run sess-abc "print(40+2)" --lang python
  $ cap cp ./app.py sess-abc:/workspace/app.py
  $ cap shot sess-abc -o frame.png
  $ cap live sess-abc                      # watch the desktop live, take over
  $ cap handoff sess-abc "Please sign in"  # the AI asks you, waits for Done
  $ cap snapshot create sess-abc -n "before-upgrade"
  $ cap volume create data 10
  $ cap skill save ./krita-painting        # what the AI learned, as a skill
  $ cap capsule destroy sess-abc

Docs: https://docs.capsulate.dev   ·   cap <command> --help for details
`,
);

program
  .parseAsync(process.argv)
  .then(async () => {
    // 12R-14: best-effort outdated-client nudge (throttled, never blocks/affects exit).
    const o = program.opts();
    const baseUrl = o.baseUrl || process.env.CAPSULATE_BASE_URL || loadConfig().baseUrl || DEFAULT_BASE_URL;
    await maybeNotifyUpdate(baseUrl, !!o.json);
  })
  .catch((err) => {
    // ExitError means a command already printed its message and set the exit code.
    if (!(err instanceof ExitError)) {
      console.error(err instanceof Error ? err.message : String(err));
    }
    if (!process.exitCode) process.exitCode = 1;
  });
