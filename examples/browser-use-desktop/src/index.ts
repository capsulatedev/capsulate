// browser-use on a real desktop. The agent (agent.py) runs inside a Capsulate Linux desktop and drives the Chrome
// on its screen, so you can watch it browse from a link, take the screen if it needs a person, and replay the
// recording afterwards. This program sets it up, runs it and prints the agent's answer.
//
//   npm install
//   export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
//   export OPENAI_API_KEY="sk-..."            # handed to the agent on stdin, never on a command line
//   npm start                                  # or: npm start -- "your own task"
import { readFileSync } from "node:fs";
import { Capsulate } from "@capsulate/sdk";

const openaiKey = process.env.OPENAI_API_KEY;
if (!process.env.CAPSULATE_API_KEY || !openaiKey) {
  console.error("Set CAPSULATE_API_KEY and OPENAI_API_KEY first.");
  process.exit(1);
}
const task = process.argv.slice(2).join(" ");
const model = process.env.OPENAI_MODEL ?? "gpt-5.4-mini";
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`; // one shell word

const DIR = "/tmp/capsulate-example";
const cap = new Capsulate();
const box = await cap.capsules.launch({ template: "ubuntu-desktop", size: "2c4g", record: true });
console.log(`launched ${box.id}`);

let failed = false;
try {
  // "control": the link also lets a person take the screen, for a sign-in or a captcha.
  console.log(`watch it live: ${(await box.consoleLink({ mode: "control" })).url}`);
  await box.browser.open("about:blank");

  // browser-use needs Python 3.11 or later; the desktop has 3.10, so uv brings its own.
  const setup = await box.exec(
    [
      "bash",
      "-lc",
      `mkdir -p ${DIR} && curl -LsSf https://astral.sh/uv/install.sh | sh >/dev/null && ~/.local/bin/uv venv -q --python 3.12 ${DIR}/venv && ~/.local/bin/uv pip install -q --python ${DIR}/venv/bin/python 'browser-use>=1.0,<1.1'`,
    ],
    { timeoutSec: 600 },
  );
  if (setup.exitCode !== 0) throw new Error(`setup failed:\n${setup.stderr}`);
  console.log("browser-use installed");

  await box.writeFile(`${DIR}/agent.py`, readFileSync(new URL("../agent.py", import.meta.url), "utf8"));
  // The key goes in on stdin, so it is never on a command line. A command this long keeps its stdin in a private
  // temporary folder inside the capsule, which goes away with the capsule at the end.
  const run = await box.exec(
    [
      "bash",
      "-c",
      `read -r OPENAI_API_KEY && export OPENAI_API_KEY OPENAI_MODEL=${sq(model)} ANONYMIZED_TELEMETRY=false && cd ${DIR} && venv/bin/python agent.py${task ? ` ${sq(task)}` : ""}`,
    ],
    { stdin: `${openaiKey}\n`, timeoutSec: 600 },
  );
  const answer = run.stdout.split("\n").find((l) => l.startsWith("RESULT:"));
  console.log(answer ?? run.stdout.slice(-2000));
  if (run.exitCode !== 0) {
    failed = true;
    console.error(`the agent did not finish (exit ${run.exitCode}):\n${run.stderr.slice(-2000)}`);
  }
} finally {
  await box.destroy();
  console.log(`destroyed ${box.id}; the recording is on its run page in the dashboard`);
}
process.exit(failed ? 1 : 0);
