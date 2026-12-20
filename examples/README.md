# Capsulate examples

Seventeen small programs you can copy and run. Each folder has its own README with what it does,
how long it takes, and what it costs in credits with the arithmetic written out.

| Example | What it shows | Language |
| --- | --- | --- |
| [python-requests-hello](./python-requests-hello) | The REST API with nothing but `requests`: launch, wait, exec, destroy | Python |
| [speed-test](./speed-test) | Times create, first command and snapshot from your own machine, round after round, with median and p95 | TypeScript |
| [openai-agents-sandbox](./openai-agents-sandbox) | An OpenAI Agents SDK `SandboxAgent` whose shell and file tools run on a Capsulate Linux computer | Python |
| [ts-agent-loop](./ts-agent-loop) | An agent that drives a capsule, using the Vercel AI SDK v5 and `@capsulate/ai-tools` | TypeScript |
| [langgraph-agent](./langgraph-agent) | A LangGraph.js ReAct agent that writes and runs code on a Linux capsule through the LangChain tool specs | TypeScript |
| [mastra-agent](./mastra-agent) | A Mastra agent with the Capsulate tools plugged in as they are | TypeScript |
| [claude-computer-use](./claude-computer-use) | Claude computer use on a desktop capsule, through the Anthropic SDK's tool runner, checked from inside at the end | TypeScript |
| [openai-computer-use](./openai-computer-use) | OpenAI computer use on a desktop capsule: the Responses API's `computer` tool loop, checked from inside at the end | TypeScript |
| [playwright-desktop](./playwright-desktop) | A Playwright test in the Chrome on a desktop capsule's screen, watched live and recorded, with a screenshot brought back | TypeScript and Python |
| [browser-use-desktop](./browser-use-desktop) | A browser-use agent on a desktop capsule you can watch and take over for a sign-in | TypeScript and Python |
| [mcp-claude-desktop](./mcp-claude-desktop) | Wiring the MCP server into Claude Desktop or Cursor | JSON config |
| [claude-code-live-handoff](./claude-code-live-handoff) | Claude Code works on a desktop you watch live, narrates each step, and hands you the screen for a choice or a sign in | JSON config and a prompt |
| [desktop-checkpoint-rollback](./desktop-checkpoint-rollback) | Checkpoint a desktop capsule, break something, roll back, verify | TypeScript |
| [desktop-handoff-rollback](./desktop-handoff-rollback) | The script behind the recording on capsulate.dev: an agent works on a desktop you watch by link, makes a mistake, hands you the screen, and restores a checkpoint | TypeScript |
| [desktop-batch-form-fill](./desktop-batch-form-fill) | Records through a web form in the capsule's own Chrome, then a desktop app in one `runActions` call, every step timed, on Linux or Windows | TypeScript |
| [skill-krita-painting](./skill-krita-painting) | A skill learned once and replayed in minutes: import it, rehearse it, paint a new picture in Krita from its procedures | TypeScript |
| [github-action-pr-test](./github-action-pr-test) | Run a pull request's tests inside a capsule from CI | GitHub Actions |

## Before you start

1. Create an API key in the dashboard under Settings, API and Keys.
2. Export it: `export CAPSULATE_API_KEY="cap_live_..."` (PowerShell: `$env:CAPSULATE_API_KEY="cap_live_..."`).
3. Optional: point at another origin with `CAPSULATE_BASE_URL`. The default is `https://api.capsulate.dev`.

## Reading the cost lines

Compute is metered per second, by size, and billed only while a capsule is active.
1 credit is 0.01 USD. A new account gets 100 free credits when it confirms its email, enough
for about 12 hours on Micro; free credits last 30 days.

| Size | vCPU and RAM | Per hour | Credits per hour |
| --- | --- | --- | --- |
| Nano `1c512m` | 1 vCPU, 512 MB | 0.04 USD | 4 credits |
| Micro `1c2g` | 1 vCPU, 2 GB | 0.08 USD | 8 credits |
| Standard `2c4g` | 2 vCPU, 4 GB | 0.16 USD | 16 credits |
| Performance `4c8g` | 4 vCPU, 8 GB | 0.32 USD | 32 credits |

Clicks, keystrokes, screenshots and commands are free. You pay for the machine's time, so the
one number that matters in every example below is how long the capsule stays alive.

Usage comes out of your team's credit balance. When it runs low, buy a credit pack in the
dashboard under Settings, Billing.

## Free tier, in one line

One capsule at a time, 60 minutes of maximum lifetime, size `1c2g` by default, Linux only, and
60 API requests per minute per key. Destroy a capsule before launching the next one, or a launch
answers `403` with code `policy_denied`.
