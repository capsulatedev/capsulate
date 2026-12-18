"""A LangChain agent (create_agent, LangChain 1.x) with a Capsulate computer as its tools.

    pip install capsulate langchain langchain-anthropic
    export CAPSULATE_API_KEY=cap_live_... ANTHROPIC_API_KEY=...
    python langchain_agent.py
"""

import os

from langchain.agents import create_agent
from langchain.tools import tool

from capsulate import Capsulate

cap = Capsulate()
box = cap.capsules.launch(template="ubuntu", size="2c4g")


@tool
def run_command(command: str) -> str:
    """Run a shell command in an isolated Linux computer and return exit code, stdout and stderr."""
    out = box.run(command, timeout_sec=120)
    return f"exit {out.get('exitCode')}\n{out.get('stdout', '')}{out.get('stderr', '')}"


@tool
def read_file(path: str) -> str:
    """Read a text file from the isolated computer."""
    return box.read_text(path)


agent = create_agent(
    model=os.environ.get("CAPSULATE_EXAMPLE_MODEL", "anthropic:claude-sonnet-5-5"),
    tools=[run_command, read_file],
    system_prompt="You work in a Linux computer through run_command and read_file.",
)

try:
    state = agent.invoke({"messages": [{"role": "user", "content": "How much disk and memory does the computer have?"}]})
    print(state["messages"][-1].content)
finally:
    box.destroy()
