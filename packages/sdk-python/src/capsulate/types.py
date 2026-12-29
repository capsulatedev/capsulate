"""Shapes the SDK itself builds (the API's own answers are in ``capsulate.models``)."""

from __future__ import annotations

from typing import Any, Dict, List, Mapping, TypedDict, Union

from .models import ControlStatus, Recording, TraceEvent

#: One step of ``run_actions`` or of a run: ``{"do": "<verb>", ...that verb's own fields}``, with the optional
#: ``frame``, ``save``, ``expect`` and ``optional`` (see ``Capsule.run_actions``).
RunStep = Dict[str, Any]

#: An element selector: any of ``role``, ``name``, ``text`` (name or value), ``exact``, ``state``.
Selector = Mapping[str, Any]


class TaskFile(TypedDict):
    """A file for a task (``runs.task(files=...)``): copied to the desktop before the model starts, and named in the
    task's words. ``content`` is text (written as UTF-8) or bytes."""

    #: The file's name on the desktop: no folder, not starting with a dot.
    name: str
    content: Union[str, bytes]


class _HandbackResultBase(TypedDict):
    #: True when the screen came back (nobody holds it as a person any more); False at the timeout.
    handedBack: bool
    control: ControlStatus


class HandbackResult(_HandbackResultBase, total=False):
    """What ``handoff`` and ``wait_for_handback`` answer."""

    #: What the person said when handing back, if anything.
    note: str
    #: From the handoff: the one-tap control link to the screen, until ``linkExpiresAt`` (30 minutes).
    link: str
    linkExpiresAt: str
    #: From the handoff: True when the capsule's owner is being mailed the note and the link.
    emailed: bool


class _RunArtifactBase(TypedDict):
    path: str


class RunArtifact(_RunArtifactBase, total=False):
    """A file pulled out of the capsule for a run report, or why it could not be."""

    contentB64: str
    bytes: int
    truncated: bool
    error: str


class RunReport(TypedDict):
    """Proof of a run: the action trace, the capsule's recordings and the files it made."""

    sessionId: str
    trace: List[TraceEvent]
    recordings: List[Recording]
    artifacts: List[RunArtifact]


__all__ = ["HandbackResult", "RunArtifact", "RunReport", "RunStep", "Selector"]
