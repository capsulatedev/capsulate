# browser-use-desktop

## What it does

Runs a [browser-use](https://github.com/browser-use/browser-use) agent on a real Linux desktop
that you can watch and take over. The agent (`agent.py`) runs inside a Capsulate desktop capsule
and drives the Chrome on its screen, so every page and click shows in the live link and in the
recording. The program launches the capsule, installs browser-use, runs the agent with your task,
prints its answer, and destroys the capsule.

The link it prints is a control link: if the agent meets a sign-in or a captcha, you can take the
screen, do that step yourself, and hand it back.

```python
browser = Browser(cdp_url="http://127.0.0.1:9222", keep_alive=True)
agent = Agent(task=TASK, llm=ChatOpenAI(model="gpt-5.4-mini"), browser=browser)
history = await agent.run(max_steps=25)
```

## Run it

```bash
npm install
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
export OPENAI_API_KEY="sk-..."
npm start
```

Your own task: `npm start -- "Find the cheapest flight from Berlin to Lisbon next Friday on Google Flights"`.
Another model: `OPENAI_MODEL=... npm start`.

Expected output, roughly:

```
launched sess-ubuntu-22.04-desktop-0a1b2c3d
watch it live: https://app.capsulate.dev/live/sess-ubuntu-22.04-desktop-0a1b2c3d?t=...
browser-use installed
RESULT: The top story is "...", with 214 comments.
destroyed sess-ubuntu-22.04-desktop-0a1b2c3d; the recording is on its run page in the dashboard
```

## Your OpenAI key

The key goes to the agent on stdin, never on a command line, so it does not show in the capsule's
process list or activity feed. A command that runs this long keeps its stdin in a private
temporary folder inside the capsule until the capsule is destroyed at the end of the run. Use a
key you can revoke, and do not hand the capsule's control link to anyone you would not give the
key to.

browser-use's telemetry is turned off (`ANONYMIZED_TELEMETRY=false`).

## Expected time

About 35 seconds for the default task, measured on a live run (2026-12-18) with `gpt-5.4-mini`:
installing browser-use 1.0 (it brings Python 3.12 through `uv`, because the desktop has 3.10), then
four agent steps. The version is pinned to 1.0.x: its 1.0 release changed how a run reports success,
and the exit code follows that (a finished run with an answer and no explicit failure exits 0).

## Expected cost

Capsulate: one Standard `2c4g` capsule at 16 credits an hour, metered per second; on the live run
it was alive 32 seconds: about 0.144 credits, about 0.0014 USD. Clicks, commands and screenshots are
free.

OpenAI: billed by OpenAI on your key, for each step the agent takes.

## Files

- `src/index.ts`: launches, installs, runs the agent, destroys.
- `agent.py`: the browser-use agent that runs inside the capsule.
