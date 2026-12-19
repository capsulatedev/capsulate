# mastra-agent

## What it does

Gives a Mastra agent a real Linux machine. Mastra takes Vercel AI SDK tools as they are, so the
Capsulate tools from `@capsulate/ai-tools` plug straight into an `Agent`. The model launches a
capsule, fetches a file with `curl`, counts its lines, destroys the capsule and answers.

```ts
import { Agent } from "@mastra/core/agent";
import { CAPSULATE_GUIDANCE, capsulateTools } from "@capsulate/ai-tools";

const agent = new Agent({
  id: "capsulate-worker",
  name: "Capsulate worker",
  instructions: CAPSULATE_GUIDANCE,
  model: "openai/gpt-5.4-mini",
  tools: capsulateTools({ apiKey }),
});
const result = await agent.generate(task, { maxSteps: 10 });
```

## Run it

```bash
npm install
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
export OPENAI_API_KEY="sk-..."
npm start
```

Your own task: `npm start -- "Launch a capsule and tell me which Python version it has"`.
Another model: `MODEL=<provider>/<model> npm start` with that provider's key set, through
Mastra's model router.

Expected output, roughly:

```
  called capsulate_launch_capsule
  called capsulate_exec
  called capsulate_destroy_capsule

212
```

The number is the line count of `https://capsulate.dev/llms.txt` on the day you run it.

## Which tools

`capsulateTools` returns every Capsulate tool keyed by name; the example passes five (launch, exec,
write file, read file, destroy) to keep the prompt small. Add the desktop tools
(`capsulate_ui_tree`, `capsulate_click_element`, `capsulate_ocr`) for work on a desktop capsule.
In a Mastra project, the same `agent` can go into `new Mastra({ agents: { worker: agent } })`.

## Expected time

About 12 seconds, measured on a live run (2026-12-18) with `gpt-5.4-mini`; the capsule was alive
3 seconds of it.

## Expected cost

Capsulate: one Micro `1c2g` capsule at 8 credits an hour, metered per second; on the live run it
was alive 3 seconds: about 0.007 credits, under 0.001 USD.

Your model provider bills the tokens separately. Capsulate does not meter tool calls.

## If the model forgets to destroy the capsule

A free account runs one capsule at a time, so the next launch answers `403` with code
`policy_denied`. Clean up with `npx @capsulate/cli capsule list` and
`npx @capsulate/cli capsule destroy <id>`.

## Files

- `src/index.ts`: the program.
