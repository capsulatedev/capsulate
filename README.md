# Capsulate

[![npm](https://img.shields.io/npm/v/@capsulate/sdk?label=npm)](https://www.npmjs.com/package/@capsulate/sdk)
[![npm downloads](https://img.shields.io/npm/dm/@capsulate/sdk)](https://www.npmjs.com/package/@capsulate/sdk)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Tests](https://github.com/capsulatedev/capsulate/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/capsulatedev/capsulate/actions/workflows/ci.yml)

Real computers for AI agents. A capsule is a full KVM virtual machine, Linux headless, Linux desktop, or Windows Server desktop for invited testers, taken from a warm pool: a headless capsule answers its first command in 0.46 s and a desktop is ready in 1.1 s (medians measured on production in December 2026). Your agent gets exec, files, screenshots, the OS accessibility tree (AT-SPI on Linux, UIAutomation on Windows), checkpoint and rollback of the whole machine, and session replay.

<a href="https://capsulate.dev"><img src=".github/media/capsulate-session.gif" width="720" alt="An agent on a Capsulate Linux desktop writes a report and checks it, empties it by mistake, hands the screen to a person by link, and a checkpoint restores the report."></a>

<sub>A real session, recorded on 12 December 2026, played at 2x with waiting cut: the agent writes a report and checks it, a staged mistake empties it, the agent hands the screen to a person by link, and a checkpoint restores the machine. The script is <a href="examples/desktop-handoff-rollback">examples/desktop-handoff-rollback</a>.</sub>

**Free to start:** [sign up](https://app.capsulate.dev/register) and get 100 credits when you confirm your email, enough for about 12 hours on a small Linux desktop.

This repository is the doorway: everything a developer installs to talk to Capsulate. It is MIT licensed. The engine (the control plane and the node agent) runs on our own servers in Helsinki and Falkenstein and is not in this repository.

| Package | What it is | Install |
|---|---|---|
| [`@capsulate/sdk`](packages/sdk) | TypeScript client, zero dependencies | `npm i @capsulate/sdk` |
| [`capsulate`](packages/sdk-python) | Python client, blocking and asyncio, the same calls (PyPI) | `pip install capsulate` |
| [`@capsulate/cli`](apps/cli) | The `cap` command line | `npm i -g @capsulate/cli` |
| [`@capsulate/mcp`](apps/mcp) | MCP server for Claude Desktop, Cursor and any MCP client | `npx -y @capsulate/mcp` |
| [`@capsulate/ai-tools`](packages/ai-tools) | Tool packs for the Vercel AI SDK and LangChain | `npm i @capsulate/ai-tools` |
| [`run-action`](integrations/github-action) | GitHub Action: run a step inside a capsule | `uses: capsulatedev/run-action@v1` |

The MCP server is listed on Glama, where you can browse its tools and see its quality score:

[![capsulatedev/capsulate MCP server](https://glama.ai/mcp/servers/capsulatedev/capsulate/badges/score.svg)](https://glama.ai/mcp/servers/capsulatedev/capsulate)

## Quickstart

One command from nothing to a Linux desktop you can watch (it signs you in through the browser, offers the Capsulate skill to your coding agent, launches the desktop and opens a view-only link):

```bash
npx @capsulate/cli@latest init
```

Or step by step. You need an API key from the dashboard (Settings, API and Keys). Sign-up is open, no invite and no card: [app.capsulate.dev/register](https://app.capsulate.dev/register).

```bash
npm i -g @capsulate/cli
cap login --api-key cap_live_...
cap launch -t ubuntu-desktop -s 1c2g --wait
cap exec <id> -- python3 -c "print(6 * 7)"
cap shot <id> -o frame.png
cap capsule destroy <id>
```

Or from TypeScript:

```ts
import { Capsulate } from "@capsulate/sdk";

const cap = new Capsulate({ apiKey: process.env.CAPSULATE_API_KEY });
const box = await cap.capsules.launch({ template: "ubuntu-desktop", size: "1c2g" });
await box.waitUntilActive();
await box.exec(["python3", "main.py"]);
await box.findAndClick({ name: "Save" });        // find the control by name, act, verify
const cp = await box.checkpoint("before-submit"); // whole machine, under a second
await box.destroy();
```

Or from Python (`pip install capsulate`; [docs.capsulate.dev/python](https://docs.capsulate.dev/python)).

More at [docs.capsulate.dev](https://docs.capsulate.dev).

## Examples

Small programs you can copy and run, each with a README that says how long it takes and what it costs in credits.

| Example | What it shows | Language |
| --- | --- | --- |
| [python-requests-hello](examples/python-requests-hello) | The REST API with nothing but `requests`: launch, wait, exec, destroy | Python |
| [ts-agent-loop](examples/ts-agent-loop) | An agent that drives a capsule with the Vercel AI SDK and `@capsulate/ai-tools` | TypeScript |
| [claude-computer-use](examples/claude-computer-use) | Claude computer use on a desktop capsule through the Anthropic SDK's tool runner | TypeScript |
| [mcp-claude-desktop](examples/mcp-claude-desktop) | The MCP server in Claude Desktop or Cursor | JSON config |
| [claude-code-live-handoff](examples/claude-code-live-handoff) | Claude Code works on a desktop you watch live and hands you the screen for a choice or a sign in | Config and a prompt |
| [desktop-checkpoint-rollback](examples/desktop-checkpoint-rollback) | Checkpoint a desktop, break something, roll back, verify | TypeScript |
| [desktop-handoff-rollback](examples/desktop-handoff-rollback) | The session in the recording above | TypeScript |
| [desktop-batch-form-fill](examples/desktop-batch-form-fill) | Records through a web form in the capsule's Chrome, then a desktop app, in one `runActions` call | TypeScript |
| [skill-krita-painting](examples/skill-krita-painting) | A skill learned once and replayed in minutes: paint a new picture in Krita | TypeScript |
| [github-action-pr-test](examples/github-action-pr-test) | Run a pull request's tests inside a capsule from CI | GitHub Actions |

## Sizes and pricing

Machines are metered per second, from 0.04 USD an hour; clicks, keystrokes, screenshots and commands are free. New accounts get 100 free credits (1 credit is 0.01 USD), then credit packs or a monthly plan: the rates are on the [pricing page](https://capsulate.dev/pricing). Limits and known issues are listed honestly at [docs.capsulate.dev/limits](https://docs.capsulate.dev/limits): two compute nodes today (Helsinki and Falkenstein) with capacity limited on purpose and raised for real projects on request, and Windows for invited testers only.

## Questions? Talk to us

- Ask anything, or show what you built, in [Discussions](https://github.com/capsulatedev/capsulate/discussions).
- A bug in a package: [open an issue](https://github.com/capsulatedev/capsulate/issues/new).
- Anything else: hello@capsulate.dev, read by the founder.
<!-- FOUNDER_CALL: when the booking page exists, add here: "- Or [book 20 minutes with the founder](<url>)." (the same link as "Talk to the founder" on capsulate.dev) -->

## Developing

```bash
npm ci
npm run build:sdk    # the CLI, MCP server and tool packs typecheck against the built SDK types
npm run typecheck
npm run build
```

`npm run build` builds the SDK first, then the tool packs, the CLI and the MCP server.

## Security

Report vulnerabilities to security@capsulate.dev (see [SECURITY.md](SECURITY.md)). Never put a real `cap_live_` key in an issue.

## License

MIT. Copyright 2026 Milad Djahandide.
