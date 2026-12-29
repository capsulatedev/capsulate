// Claude computer use on a Capsulate desktop capsule.
//
//   npm install
//   export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
//   ant auth login                            # or: export ANTHROPIC_API_KEY="..."
//   npm start
//   npm start -- "Open Firefox and find the weather in Lisbon"   # your own task
//   ASK=1 npm start                           # a person approves every keystroke first
//
// The Anthropic SDK runs the agent loop (its tool runner) and the approval check; Capsulate is the computer.
// Claude sees screenshots of a real Ubuntu desktop in an isolated VM and drives it with the mouse and keyboard. You
// can watch it live from the link printed at the start. At the end the program checks the result from the inside,
// with a command instead of a screenshot, and destroys the capsule.

import Anthropic from "@anthropic-ai/sdk";
import type { BetaComputerConfirmContext } from "@anthropic-ai/sdk/helpers/beta/toolsets";
import { Capsulate } from "@capsulate/sdk";
import { CapsulateComputerToolset } from "@capsulate/ai-tools/claude";
import { createInterface } from "node:readline/promises";

const apiKey = process.env.CAPSULATE_API_KEY;
if (!apiKey) {
  console.error("Set CAPSULATE_API_KEY first (dashboard: Settings, API and Keys).");
  process.exit(1);
}

const TASK =
  process.argv.slice(2).join(" ") ||
  "Open the Text Editor from the applications menu, write a three line haiku about computers that sleep, " +
    "and save it as haiku.txt in the home folder. Close the editor when the file is saved.";
const ASK = process.env.ASK === "1";

// The capsule is a fresh VM with no credentials of yours, so by default every action runs and is printed.
// If you sign it in to a real account (a person can, through the console link), approve keyboard input first:
// a page on screen can try to steer what Claude types.
const KEYBOARD = new Set(["type", "key"]);
const rl = ASK ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
async function confirm(ctx: BetaComputerConfirmContext): Promise<boolean> {
  console.log(`  ${ctx.member} ${JSON.stringify(ctx.input)}`);
  if (!rl || !KEYBOARD.has(ctx.member)) return true;
  return (await rl.question(`  allow ${ctx.member}? [y/N] `)).trim().toLowerCase() === "y";
}

const cap = new Capsulate({ apiKey });
// Micro (1c2g): the largest size a Free account runs (larger sizes open with a first purchase).
const capsule = await cap.capsules.launch({ template: "ubuntu-22.04-desktop", size: "1c2g" });
console.log(`launched ${capsule.id}`);
const computer = new CapsulateComputerToolset(capsule, { confirm });

try {
  const watch = await capsule.consoleLink({ mode: "view", ttlSec: 3600 });
  console.log(`watch it live: ${watch.url}\n`);
  const { width, height } = await computer.computer.screenshotSize();
  console.log(`screen ${width}x${height}, task: ${TASK}\n`);

  // `ant auth login` or ANTHROPIC_API_KEY. The fallback re-runs a turn on another model if a safety classifier
  // declines a benign request, so a false positive does not end the run.
  const client = new Anthropic();
  const runner = client.beta.messages.toolRunner({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    thinking: { type: "adaptive", display: "updates" }, // short progress notes between actions
    output_config: { effort: "medium" },
    betas: ["thinking-display-updates-2026-08-18", "server-side-fallback-2026-07-01"],
    fallbacks: "default",
    max_iterations: 40,
    system:
      "You operate an Ubuntu 22.04 GNOME desktop in an isolated cloud VM. Take a screenshot before you act and " +
      "after anything that changes the screen. Prefer keyboard shortcuts when they are reliable. When the task is " +
      "done, say in one sentence what you did.",
    tools: [computer],
    messages: [{ role: "user", content: TASK }],
  });

  for await (const message of runner) {
    for (const block of message.content) {
      if (block.type === "text" && block.text.trim()) console.log(`claude: ${block.text.trim()}`);
      if (block.type === "thinking" && block.thinking.trim()) console.log(`claude: ${block.thinking.trim()}`);
    }
    if (message.stop_reason === "refusal") console.log("claude declined the task.");
  }

  // Check the work from the inside: one command, no screenshot.
  if (process.argv.length <= 2) {
    const out = await capsule.run('f=$(find /root /home -maxdepth 3 -name haiku.txt 2>/dev/null | head -1); [ -n "$f" ] && cat "$f"');
    if (out.exitCode !== 0 || !out.stdout.trim()) throw new Error("haiku.txt was not saved");
    console.log(`\nverified, haiku.txt holds:\n${out.stdout.trim()}`);
  }
} finally {
  rl?.close();
  await computer.close();
  await capsule.destroy();
  console.log(`destroyed ${capsule.id}`);
}
