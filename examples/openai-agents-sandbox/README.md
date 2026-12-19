# openai-agents-sandbox

## What it does

Runs an [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/) `SandboxAgent` on a Capsulate Linux
computer. The agent keeps the SDK's own shell and file tools; `capsulate-openai-agents` makes a capsule the sandbox
behind them. It writes a small program, runs it, fixes it if it fails, and answers. The capsule is launched for the
run and destroyed when the run ends, also when the run fails.

```python
async with CapsulateSandboxClient() as client:
    result = await Runner.run(
        agent,
        task,
        run_config=RunConfig(
            sandbox=SandboxRunConfig(client=client, options=CapsulateSandboxClientOptions(size="1c2g"))
        ),
    )
```

Every command the agent runs is a real process on its own virtual machine, so it can `apt-get install`, start a
database, or run Docker, and nothing it does reaches your machine.

## Run it

```bash
pip install capsulate-openai-agents
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
export OPENAI_API_KEY="sk-..."
python main.py
```

Python 3.10 or newer. Your own task: `python main.py "Clone https://github.com/pallets/click and run its tests"`.
Another model: `OPENAI_MODEL=... python main.py`.

Expected output, roughly:

```
RESULT: The last prime primes.py printed is 71.
done in 25 s; the capsule is destroyed
```

## Expected time

About 20 seconds for the default task, measured on a live run (2026-12-18): the capsule was alive 15 seconds, a
warm launch takes a second or two, and the rest is the model thinking between two or three commands. A task that
installs packages or runs a test suite takes as long as it would on a small Linux server.

## Expected cost

Size `1c2g` (Micro) is 8 credits an hour, metered per second while the capsule is alive.

```
8 credits/hour x 15 seconds alive = about 0.033 credits = about 0.0003 USD
```

The OpenAI tokens are billed by OpenAI, separately.

## What to change first

- `size="2c4g"` for builds and test suites (16 credits an hour).
- `template="ubuntu-22.04-desktop"` gives the agent a Linux desktop; take its console link with
  `capsule_of(session).console_link()` to watch it (see the package README).
- `env_vars={...}` in `CapsulateSandboxClientOptions` sets variables for every command. Do not put a key there that
  you would not give to the model: the agent can read its own environment.
- Long commands: the SDK's shell tool stops a command after `yield_time_ms` (10 seconds unless the model asks for
  more). The instructions in `main.py` tell the model to ask for more, up to 600 seconds.
