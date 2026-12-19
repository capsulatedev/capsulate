"""An OpenAI Agents SDK SandboxAgent that works on a Capsulate Linux computer.

The agent gets the SDK's own shell and file tools; Capsulate is the sandbox behind them. It writes a small program,
runs it, fixes it if it fails, and reports. The capsule is launched for the run and destroyed when the run ends.

    pip install capsulate-openai-agents
    export CAPSULATE_API_KEY=cap_live_...
    export OPENAI_API_KEY=sk-...
    python main.py ["your own task"]
"""

from __future__ import annotations

import asyncio
import os
import sys
import time

from agents import RunConfig, Runner
from agents.sandbox import SandboxAgent, SandboxRunConfig
from capsulate_openai_agents import CapsulateSandboxClient, CapsulateSandboxClientOptions

TASK = (
    "Write primes.py that prints the first 20 prime numbers on one line, run it with python3, "
    "and answer with the last prime it printed."
)

INSTRUCTIONS = (
    "You work on a fresh Ubuntu 22.04 Linux computer with python3 and internet access. "
    "Do the task with your shell and file tools, check the result by running it, and answer in one or two sentences. "
    "For a command that may take longer than 10 seconds (installs, builds, test runs), "
    "pass yield_time_ms up to 600000."
)


async def main() -> None:
    task = " ".join(sys.argv[1:]) or TASK
    agent = SandboxAgent(name="capsule coder", instructions=INSTRUCTIONS)
    model = os.environ.get("OPENAI_MODEL")
    if model:
        agent.model = model

    started = time.monotonic()
    async with CapsulateSandboxClient() as client:  # CAPSULATE_API_KEY from the environment
        result = await Runner.run(
            agent,
            task,
            run_config=RunConfig(
                sandbox=SandboxRunConfig(
                    client=client,
                    options=CapsulateSandboxClientOptions(template="ubuntu-22.04-headless", size="1c2g"),
                ),
            ),
            max_turns=20,
        )
    print(f"RESULT: {result.final_output}")
    print(f"done in {time.monotonic() - started:.0f} s; the capsule is destroyed")


if __name__ == "__main__":
    asyncio.run(main())
