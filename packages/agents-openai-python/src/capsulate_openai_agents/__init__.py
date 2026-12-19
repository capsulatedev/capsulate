"""Capsulate sandboxes for the OpenAI Agents SDK: a ``SandboxAgent`` runs its commands and files on a Capsulate
Linux computer. See ``CapsulateSandboxClient``."""

from .sandbox import (
    DEFAULT_TEMPLATE,
    CapsulateSandboxClient,
    CapsulateSandboxClientOptions,
    CapsulateSandboxSession,
    CapsulateSandboxSessionState,
    capsule_of,
)

__version__ = "0.1.0"

__all__ = [
    "DEFAULT_TEMPLATE",
    "CapsulateSandboxClient",
    "CapsulateSandboxClientOptions",
    "CapsulateSandboxSession",
    "CapsulateSandboxSessionState",
    "__version__",
    "capsule_of",
]
