# langgraph-agent

## What it does

Gives a LangGraph agent a real Linux machine. LangGraph's prebuilt ReAct agent runs the loop, and
the Capsulate tools from `@capsulate/ai-tools` let the model launch a capsule, write a Python file
into it, run it, read the output and destroy the capsule. Then it answers.

The tools come as LangChain specs (`capsulateLangChainSpecs`), so they work in any LangChain or
LangGraph agent, with any chat model LangChain supports.

```ts
import { createReactAgent } from "@langchain/langgraph/prebuilt";
import { DynamicStructuredTool } from "@langchain/core/tools";
import { CAPSULATE_GUIDANCE, capsulateLangChainSpecs } from "@capsulate/ai-tools";

const tools = capsulateLangChainSpecs({ apiKey }).map((s) => new DynamicStructuredTool(s));
const agent = createReactAgent({ llm: new ChatOpenAI({ model: "gpt-5.4-mini" }), tools, prompt: CAPSULATE_GUIDANCE });
await agent.invoke({ messages: [{ role: "user", content: task }] });
```

## Run it

```bash
npm install
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
export OPENAI_API_KEY="sk-..."
npm start
```

Your own task: `npm start -- "Launch a capsule, clone https://github.com/... and run its tests"`.
Another model: `OPENAI_MODEL=... npm start`, or swap `ChatOpenAI` for any LangChain chat model.

Expected output, roughly:

```
  called capsulate_launch_capsule
  called capsulate_write_file
  called capsulate_exec
  called capsulate_destroy_capsule

46368
```

## Which tools

The example hands the model five tools: launch, exec, write file, read file and destroy. A short
list keeps the prompt small. `capsulateLangChainSpecs` returns every Capsulate tool; filter it to
what the job needs, and add `capsulate_ui_tree`, `capsulate_click_element` and `capsulate_ocr`
when the agent works on a desktop.

`CAPSULATE_GUIDANCE` is a short system prompt that tells the model how capsules behave (launch
once, reuse the id, destroy at the end).

## Expected time

About 13 seconds, measured on a live run (2026-12-18) with `gpt-5.4-mini`. The capsule launches in
a few seconds and the commands are instant; the wall clock is the model thinking between steps.

## Expected cost

Capsulate: one Micro `1c2g` capsule at 8 credits an hour, metered per second; on the live run it
was alive 4 seconds: about 0.009 credits, under 0.001 USD.

Your model provider bills the tokens separately. Capsulate does not meter tool calls.

## If the model forgets to destroy the capsule

A free account runs one capsule at a time, so the next launch answers `403` with code
`policy_denied`. Clean up from the terminal:

```bash
npx @capsulate/cli capsule list
npx @capsulate/cli capsule destroy <id>
```

## Files

- `src/index.ts`: the program.
