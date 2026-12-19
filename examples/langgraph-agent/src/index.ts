// A LangGraph agent with a real Linux machine. LangGraph's prebuilt ReAct agent runs the loop; the Capsulate
// tools from @capsulate/ai-tools let the model launch a capsule, run code, read and write files and destroy it.
//
//   npm install
//   export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
//   export OPENAI_API_KEY="sk-..."            # or swap ChatOpenAI for any LangChain chat model
//   npm start
import { createReactAgent } from "@langchain/langgraph/prebuilt";
import { ChatOpenAI } from "@langchain/openai";
import { DynamicStructuredTool, type StructuredToolInterface } from "@langchain/core/tools";
import { CAPSULATE_GUIDANCE, capsulateLangChainSpecs } from "@capsulate/ai-tools";

const apiKey = process.env.CAPSULATE_API_KEY;
if (!apiKey || !process.env.OPENAI_API_KEY) {
  console.error("Set CAPSULATE_API_KEY and OPENAI_API_KEY first.");
  process.exit(1);
}

// Every Capsulate tool as a LangChain tool. A smaller set keeps the prompt short: pick the ones this job needs.
const wanted = new Set(["capsulate_launch_capsule", "capsulate_exec", "capsulate_write_file", "capsulate_read_file", "capsulate_destroy_capsule"]);
const specs = capsulateLangChainSpecs({ apiKey });
// The specs carry zod schemas; typing them through LangChain's schema generics is too deep for TypeScript, so
// each spec goes in as LangChain's own constructor fields.
type ToolFields = ConstructorParameters<typeof DynamicStructuredTool>[0];
const tools: StructuredToolInterface[] = specs
  .filter((s) => wanted.has(s.name))
  .map((s) => new DynamicStructuredTool(s as unknown as ToolFields) as unknown as StructuredToolInterface);
if (tools.length !== wanted.size) {
  console.error(`expected ${[...wanted].join(", ")}; this @capsulate/ai-tools has ${specs.map((s) => s.name).join(", ")}`);
  process.exit(1);
}

const agent = createReactAgent({
  llm: new ChatOpenAI({ model: process.env.OPENAI_MODEL ?? "gpt-5.4-mini" }),
  tools,
  prompt: CAPSULATE_GUIDANCE,
});

const task =
  process.argv.slice(2).join(" ") ||
  [
    "Launch a capsule from template ubuntu-22.04-headless at size 1c2g.",
    "Write /root/fib.py that prints the first 25 Fibonacci numbers, one per line, and run it with python3.",
    "Destroy the capsule when you are done, even if something failed.",
    "Then answer with the 25th number and nothing else.",
  ].join("\n");

const result = await agent.invoke({ messages: [{ role: "user", content: task }] }, { recursionLimit: 30 });

for (const m of result.messages) {
  const calls = (m as { tool_calls?: Array<{ name: string }> }).tool_calls ?? [];
  for (const c of calls) console.log(`  called ${c.name}`);
}
const last = result.messages[result.messages.length - 1];
console.log(`\n${typeof last.content === "string" ? last.content : JSON.stringify(last.content)}`);
