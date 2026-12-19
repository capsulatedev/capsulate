// A Mastra agent with a real Linux machine. Mastra takes Vercel AI SDK tools as they are, so the Capsulate tools
// from @capsulate/ai-tools plug straight into an Agent: the model launches a capsule, works in it and destroys it.
//
//   npm install
//   export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
//   export OPENAI_API_KEY="sk-..."            # MODEL picks another provider through Mastra's model router
//   npm start
import { Agent } from "@mastra/core/agent";
import { CAPSULATE_GUIDANCE, capsulateTools } from "@capsulate/ai-tools";

const apiKey = process.env.CAPSULATE_API_KEY;
if (!apiKey) {
  console.error("Set CAPSULATE_API_KEY first (dashboard: Settings, API and Keys), and your model provider's key.");
  process.exit(1);
}

const all = capsulateTools({ apiKey });
const pick = ["capsulate_launch_capsule", "capsulate_exec", "capsulate_write_file", "capsulate_read_file", "capsulate_destroy_capsule"];
const tools = Object.fromEntries(pick.map((name) => [name, all[name]]));
if (pick.some((name) => !all[name])) {
  console.error(`this @capsulate/ai-tools lacks one of ${pick.join(", ")}`);
  process.exit(1);
}

const agent = new Agent({
  id: "capsulate-worker",
  name: "Capsulate worker",
  instructions: CAPSULATE_GUIDANCE,
  model: process.env.MODEL ?? "openai/gpt-5.4-mini",
  tools,
});

const task =
  process.argv.slice(2).join(" ") ||
  [
    "Launch a capsule from template ubuntu-22.04-headless at size 1c2g.",
    "In it, use curl to fetch https://capsulate.dev/llms.txt and count its lines with wc -l.",
    "Destroy the capsule when you are done, even if something failed.",
    "Then answer with the line count and nothing else.",
  ].join("\n");

const result = await agent.generate(task, { maxSteps: 10 });
for (const step of result.steps ?? []) {
  for (const call of step.toolCalls ?? []) console.log(`  called ${(call as { toolName?: string; payload?: { toolName?: string } }).toolName ?? (call as { payload?: { toolName?: string } }).payload?.toolName}`);
}
console.log(`\n${result.text}`);
