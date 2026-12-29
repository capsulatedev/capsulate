// FEAT-140 (decision 95): `cap task` names its model by key name, and a task run reads as a task.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Run } from "@capsulate/sdk";
import { describeRun, taskExtras, taskModel } from "./commands/runs.js";

test("taskModel: the Capsulate model by default, the team's own key by name, Claude Code only with Anthropic", () => {
  assert.deepEqual(taskModel({}), { provider: "capsulate" });
  assert.deepEqual(taskModel({ key: "ANTHROPIC_KEY" }), { provider: "anthropic", key: "ANTHROPIC_KEY" });
  assert.deepEqual(taskModel({ model: "anthropic", key: "ANTHROPIC_KEY", claudeCode: true, modelName: "claude-opus-5-6" }), {
    provider: "anthropic",
    key: "ANTHROPIC_KEY",
    name: "claude-opus-5-6",
    agent: "claude-code",
  });
  assert.throws(() => taskModel({ model: "anthropic" }), /needs --key/);
  assert.throws(() => taskModel({ model: "capsulate", key: "K" }), /takes no key/);
  assert.throws(() => taskModel({ claudeCode: true }), /--claude-code runs Claude Code with your own Anthropic key/);
  assert.deepEqual(taskModel({ model: "openai", key: "OPENAI_KEY" }), { provider: "openai", key: "OPENAI_KEY" });
  assert.throws(() => taskModel({ model: "openai" }), /needs --key/);
  assert.throws(() => taskModel({ model: "openai", key: "OPENAI_KEY", claudeCode: true }), /--claude-code runs Claude Code with your own Anthropic key/);
  assert.throws(() => taskModel({ model: "gemini", key: "K" }), /capsulate, anthropic or openai/);
});

test("describeRun tells a task: who did it, its question and how to answer, its report and what it used", () => {
  const base = { runId: "run_t", teamId: "t", kind: "run", done: 3, replayed: 0, asked: 0, fixed: 0, workMs: 4200, createdAt: "", updatedAt: "" };
  const asking = {
    ...base,
    status: "needs_input",
    task: "Book a flight",
    model: { provider: "anthropic", key: "ANTHROPIC_KEY", agent: "claude-code" },
    waiting: { reason: "ask", question: "Which class?", options: ["Economy", "Business"], gives: ["answer"], since: "" },
  } as Run;
  assert.equal(
    describeRun(asking),
    [
      "run_t  needs_input  task by Claude Code with the key ANTHROPIC_KEY  3 actions  4.2 s",
      "  It asks: Which class?",
      "  Options: Economy, Business",
      '  Answer: cap runs reply run_t "..."',
    ].join("\n"),
  );
  const done = {
    ...base,
    status: "succeeded",
    task: "Sum the invoices",
    freeRun: true,
    model: { provider: "capsulate" },
    report: "The total is 1,240 EUR.",
    usage: { modelCalls: 7, inputTokens: 52000, outputTokens: 900, tokenCredits: 0 },
  } as Run;
  assert.equal(
    describeRun(done),
    [
      "run_t  succeeded  task by the Capsulate model (free run)  3 actions  4.2 s",
      "  Report: The total is 1,240 EUR.",
      "  Used: 7 model calls, 52000 input and 900 output tokens",
    ].join("\n"),
  );
});

test("taskExtras: -e wins over --env-file, files go by their own names, nothing given is nothing sent", () => {
  const files: Record<string, string> = { "/tmp/x/.env": "A=from-file\nB=2\n", "/tmp/x/invoices.csv": "a,b\n" };
  const read = (p: string) => {
    if (!(p in files)) throw Object.assign(new Error("no"), { code: "ENOENT" });
    return new TextEncoder().encode(files[p]);
  };
  assert.deepEqual(taskExtras({}), {});
  const got = taskExtras({ env: ["A=flag"], envFile: ["/tmp/x/.env"], file: ["/tmp/x/invoices.csv"] }, read);
  assert.deepEqual(got.env, { A: "flag", B: "2" });
  assert.equal(got.files?.length, 1);
  assert.equal(got.files![0]!.name, "invoices.csv");
  assert.equal(new TextDecoder().decode(got.files![0]!.content as Uint8Array), "a,b\n");
  assert.throws(() => taskExtras({ file: ["/tmp/x/missing.pdf"] }, read), /Cannot read --file \/tmp\/x\/missing.pdf: no such file/);
  assert.throws(() => taskExtras({ env: ["NOEQUALS"] }, read), /KEY=VALUE/);
});
