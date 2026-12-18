"""An OpenAI Agents SDK agent that works in its own isolated computer.

    pip install capsulate openai-agents
    export CAPSULATE_API_KEY=cap_live_... OPENAI_API_KEY=...
    python openai_agents.py

Each command runs inside a Capsulate capsule, never on this machine. An egress allowlist keeps the
capsule's network to the package index only.
"""

from agents import Agent, Runner, function_tool

from capsulate import Capsulate

cap = Capsulate()
box = cap.capsules.launch(template="ubuntu", size="2c4g", egress=["pypi.org", "files.pythonhosted.org"])


@function_tool
def run_command(command: str) -> str:
    """Run a shell command in the agent's Linux computer and return its exit code, stdout and stderr."""
    out = box.run(command, timeout_sec=120)
    return f"exit {out.get('exitCode')}\nstdout:\n{out.get('stdout', '')}\nstderr:\n{out.get('stderr', '')}"


@function_tool
def write_file(path: str, content: str) -> str:
    """Write a text file in the agent's computer."""
    box.write_file(path, content)
    return f"wrote {len(content)} characters to {path}"


agent = Agent(
    name="Builder",
    instructions="You have a Linux computer. Use run_command and write_file to do the task, then say what you did.",
    tools=[run_command, write_file],
)

try:
    result = Runner.run_sync(agent, "Write a Python script that prints the first 10 primes, run it, and show the output.")
    print(result.final_output)
finally:
    box.destroy()
