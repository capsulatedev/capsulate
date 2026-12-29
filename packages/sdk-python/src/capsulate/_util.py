"""Small pure helpers shared by both clients."""

from __future__ import annotations

import base64
import re
from typing import Any, Dict, Mapping, Optional, Sequence, Tuple, Union

from .errors import CapsulateError

#: A desktop's screen sizes (FEAT-111), in the API's order: a Linux desktop takes every one. Which sizes exist is the
#: server's to say (an unlisted size answers 400 with the list), so only the shape is checked here.
DESKTOP_SCREEN_SIZES: Tuple[str, ...] = (
    "1024x768",
    "1280x720",
    "1280x800",
    "1280x1024",
    "1366x768",
    "1440x900",
    "1600x900",
    "1680x1050",
    "1920x1080",
    "1920x1200",
    "2560x1440",
    "2560x1600",
)

#: The sizes a Windows desktop takes (FEAT-111 round 2): the ones its display adapter offers, at 100% scale.
WINDOWS_DESKTOP_SCREEN_SIZES: Tuple[str, ...] = (
    "1024x768",
    "1280x800",
    "1280x1024",
    "1440x900",
    "1680x1050",
    "1920x1080",
    "1920x1200",
)

ScreenSizeArg = Union[str, Mapping[str, int], Tuple[int, int]]


def drop_none(d: Mapping[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in d.items() if v is not None}


def shot(screenshot: bool, delay_ms: Optional[int]) -> Dict[str, Any]:
    """The optional screenshot-after-the-action fields of an input call."""
    f: Dict[str, Any] = {}
    if screenshot:
        f["screenshot"] = True
    if delay_ms is not None:
        f["screenshotDelayMs"] = delay_ms
    return f


def b64(content: Union[str, bytes, bytearray, memoryview]) -> str:
    raw = content.encode() if isinstance(content, str) else bytes(content)
    return base64.b64encode(raw).decode("ascii")


def unb64(data: Optional[str]) -> bytes:
    return base64.b64decode(data or "")


_SIZE = re.compile(r"^(\d+)x(\d+)$")


def desktop_screen(size: ScreenSizeArg, path: str) -> Dict[str, int]:
    """``"1920x1080"``, ``(1920, 1080)`` or ``{"width": 1920, "height": 1080}`` as the API's ``{width, height}``."""
    if isinstance(size, str):
        m = _SIZE.match(size.strip())
        if m:
            return {"width": int(m.group(1)), "height": int(m.group(2))}
    elif isinstance(size, tuple) and len(size) == 2 and all(isinstance(v, int) for v in size):
        return {"width": size[0], "height": size[1]}
    elif isinstance(size, Mapping) and isinstance(size.get("width"), int) and isinstance(size.get("height"), int):
        return {"width": int(size["width"]), "height": int(size["height"])}
    raise CapsulateError(
        f"screen size must be WIDTHxHEIGHT, one of {', '.join(DESKTOP_SCREEN_SIZES)}", status=0, request=("POST", path)
    )


def egress_body(egress: Union[Sequence[str], Mapping[str, Any]]) -> Dict[str, Any]:
    """The launch's network allowlist: a list of hosts and CIDRs (``[]`` means no network) or ``{"allow": [...]}``."""
    if isinstance(egress, Mapping):
        return {"allow": list(egress.get("allow") or [])}
    if isinstance(egress, str):
        raise TypeError("egress is a list of hosts and CIDRs, not a string")
    return {"allow": list(egress)}


_SKILL_NAME = re.compile(r"""^name:\s*["']?([a-z0-9-]+)["']?\s*$""", re.MULTILINE)


def skill_md_name(skill_md: Optional[str]) -> Optional[str]:
    """The name in a SKILL.md frontmatter."""
    m = _SKILL_NAME.search(skill_md or "")
    return m.group(1) if m else None


def camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(p[:1].upper() + p[1:] for p in rest)


def camel_keys(d: Mapping[str, Any]) -> Dict[str, Any]:
    """Keyword arguments in the REST API's names (``skill_md`` is ``skillMd``), the ones left as None dropped."""
    return {camel(k): v for k, v in d.items() if v is not None}


#: Where a task's files go by default: a Linux desktop's Desktop folder (as the dashboard and the TypeScript SDK).
TASK_FILES_DIR = "/home/capsulate/Desktop"
#: A task's files: at most this many, each at most ``TASK_FILE_MAX_BYTES``.
TASK_FILES_MAX = 5
TASK_FILE_MAX_BYTES = 10 * 1024 * 1024
_ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")


def check_task_extras(session_id: Optional[str], env: Optional[Mapping[str, str]], files: Optional[Sequence[Mapping[str, Any]]]) -> Optional[str]:
    """Why a task's variables or files cannot go as given, or None (the TypeScript SDK's ``checkTaskExtras``)."""
    for name in env or {}:
        if not _ENV_NAME.match(name):
            return f"variable name {name!r}: letters, digits and _ only, not starting with a digit"
    if not files:
        return None
    if not session_id:
        return "files go to a running capsule: launch it first (capsules.launch) and pass session_id"
    if len(files) > TASK_FILES_MAX:
        return f"at most {TASK_FILES_MAX} files a task"
    seen = set()
    for f in files:
        name = f.get("name") or ""
        if not name or name.startswith(".") or "/" in name or "\\" in name or "\x00" in name:
            return f"file name {name!r}: a plain name, no folder, not starting with a dot"
        if name in seen:
            return f"file {name} is given twice"
        seen.add(name)
        content = f.get("content", b"")
        size = len(content.encode("utf-8")) if isinstance(content, str) else len(content)
        if size > TASK_FILE_MAX_BYTES:
            return f"file {name} is over 10 MiB"
    return None


def task_files_line(names: Sequence[str], folder: str = TASK_FILES_DIR) -> str:
    """The line a task's words get so the model knows where its files are (the same words as the dashboard's)."""
    if not names:
        return ""
    return f"\n\nThe files for this task are on the desktop, in {folder}: {', '.join(names)}."
