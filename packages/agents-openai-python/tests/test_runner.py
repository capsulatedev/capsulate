"""A whole agent run: the SDK's Runner, a SandboxAgent with its default tools, a scripted model (no OpenAI call) and
the local stand-in for Capsulate. Proves the provider plugs into the SDK the way a user wires it."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from agents import RunConfig, Runner
from agents.sandbox import Manifest, SandboxAgent, SandboxRunConfig
from agents.testing import ScriptedModel, assistant_message, function_call

from capsulate_openai_agents import CapsulateSandboxClient, CapsulateSandboxClientOptions
from fake_capsulate import FakeCapsulate


def _tool_outputs(model_input: Any) -> list[str]:
    items = model_input if isinstance(model_input, list) else []
    out: list[str] = []
    for item in items:
        if isinstance(item, dict) and item.get("type") == "function_call_output":
            value = item.get("output")
            out.append(value if isinstance(value, str) else json.dumps(value))
    return out


async def test_a_sandbox_agent_runs_a_command_in_the_capsule_and_the_capsule_is_destroyed(tmp_path: Path) -> None:
    cap = FakeCapsulate(tmp_path / "capsules")
    model = ScriptedModel(
        [
            [
                function_call(
                    "exec_command",
                    {"cmd": "printf 'print(6 * 7)' > answer.py && python3 answer.py", "yield_time_ms": 30_000},
                    call_id="call-1",
                )
            ],
            [assistant_message("The program printed 42.")],
        ]
    )
    agent = SandboxAgent(name="coder", instructions="Run what you are asked to.", model=model)
    root = tmp_path / "workspace"

    async with CapsulateSandboxClient(client=cap) as client:  # type: ignore[arg-type]
        result = await Runner.run(
            agent,
            "Write answer.py that prints 6 times 7, and run it.",
            run_config=RunConfig(
                tracing_disabled=True,
                sandbox=SandboxRunConfig(
                    client=client,
                    options=CapsulateSandboxClientOptions(size="1c2g"),
                    manifest=Manifest(root=str(root)),
                )
            ),
        )

    assert result.final_output == "The program printed 42."
    model.assert_complete()
    # The command ran in the capsule's workspace and its output went back to the model.
    assert (root / "answer.py").read_text() == "print(6 * 7)"
    outputs = _tool_outputs(model.calls[1].input)
    assert outputs and "42" in outputs[0], outputs
    # One capsule, launched with the options, destroyed when the run ended.
    assert [l["size"] for l in cap.launches] == ["1c2g"]
    assert cap.by_id["cap-1"].destroyed
