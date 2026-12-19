# capsulate-openai-agents

[Capsulate](https://capsulate.dev) sandboxes for the [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/).
A `SandboxAgent` gets a real Linux computer: its shell commands run in a capsule (its own KVM virtual machine), its
file edits go through the capsule's files API, and its workspace can be saved and restored. The capsule is destroyed
when the session ends.

Why a virtual machine and not a container: the agent can install packages, run services, use systemd and Docker, and
open a desktop if you pick a desktop template, with a kernel of its own between it and everything else.

```bash
pip install capsulate-openai-agents
export CAPSULATE_API_KEY=cap_live_...   # Dashboard, Settings, API keys
export OPENAI_API_KEY=sk-...
```

Python 3.10 or newer. It depends on `capsulate` (the Capsulate Python SDK) and `openai-agents` 0.28.

## Quickstart

```python
import asyncio

from agents import RunConfig, Runner
from agents.sandbox import SandboxAgent, SandboxRunConfig
from capsulate_openai_agents import CapsulateSandboxClient, CapsulateSandboxClientOptions


async def main() -> None:
    agent = SandboxAgent(
        name="coder",
        instructions="You work in a Linux sandbox. Write the code, run it, and report what it printed.",
    )
    async with CapsulateSandboxClient() as client:   # CAPSULATE_API_KEY from the environment
        result = await Runner.run(
            agent,
            "Write fizzbuzz.py for 1 to 15 and run it.",
            run_config=RunConfig(
                sandbox=SandboxRunConfig(
                    client=client,
                    options=CapsulateSandboxClientOptions(size="1c2g"),
                )
            ),
        )
    print(result.final_output)


asyncio.run(main())
```

## Options

`CapsulateSandboxClientOptions` says which capsule a new session launches:

| Option | Default | What |
|---|---|---|
| `template` | `ubuntu-22.04-headless` | A Capsulate template id or alias. A Linux desktop template works the same way. |
| `size` | the plan's default | Like `"1c2g"` or `"2c4g"`. |
| `region` | the nearest | Like `"hel1"`. |
| `env_vars` | none | Set for every command the agent runs. The manifest's own environment is added on top. |
| `launch_timeout_s` | 180 | How long to wait for the capsule to be ready. |

`CapsulateSandboxClient(api_key=..., base_url=..., team_id=...)` takes the same credentials as
`capsulate.AsyncCapsulate`, or `client=` for a client you already have (the sandbox client then leaves it open).

## How it maps

| The SDK asks for | Capsulate does |
|---|---|
| a new session | launches a capsule from the warm pool and waits until it is ready |
| the workspace root | the manifest's `root`; without a manifest, `$HOME/workspace` of the capsule's command user |
| a command | `exec` with the workspace as its folder, up to 600 seconds (the API's limit; longer asks are capped) |
| read and write a file | the files API, up to 32 MiB a file; files written outside `/home` are handed to the command user |
| save and restore the workspace | a tar archive made in the capsule and read through the files API (32 MiB at most) |
| resume a saved session | reattaches to the same capsule (waking it if it was suspended); if it is gone, launches a new one and restores the workspace |
| end the session | destroys the capsule |

For what the SDK has no verb for (a console link a person can watch, a screenshot, a checkpoint), make the session
yourself and take the full `capsulate` handle with `capsule_of`:

```python
from capsulate_openai_agents import capsule_of

session = await client.create(options=CapsulateSandboxClientOptions(template="ubuntu-22.04-desktop", size="2c4g"))
async with session:   # destroyed at the end of the block
    link = await capsule_of(session).console_link()   # watch the agent's desktop in a browser
    print(link["url"])
    result = await Runner.run(agent, "...", run_config=RunConfig(sandbox=SandboxRunConfig(session=session)))
```

## Limits

- A command runs at most 600 seconds. Start longer work in the background and poll it.
- The SDK's shell tool waits `yield_time_ms` for a command (10 seconds unless the model asks for more), and on a
  sandbox without an interactive terminal, like this one, the command stops there. For builds and test runs, tell the
  agent in its instructions to pass a larger `yield_time_ms` (up to 600000).
- A file read or written in one call is at most 32 MiB, and so is a saved workspace. Keep build outputs and caches
  out of the workspace, or list them in the manifest's skip paths.
- Exposed ports and interactive terminals (PTY) are not offered yet; the SDK says so when an agent asks for them.
- The Free plan runs one capsule at a time, so run one session at a time there.

## License

MIT
