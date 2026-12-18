"""Write the blocking client, ``src/capsulate/_sync``, from the asyncio source, ``src/capsulate/_async``.

    python tools/unasync.py            # write the files
    python tools/unasync.py --check    # exit 1 when a written file differs from what the source gives

Both clients are one program: the source is written once, for asyncio, and this drops ``async`` and ``await``,
turns ``__aenter__``/``__aexit__``/``aclose`` into their blocking names and removes the ``Async`` prefix from class
names (``AsyncCapsule`` is ``Capsule``; ``httpx.AsyncClient`` is ``httpx.Client``). The I/O that differs lives in
``_io.py``, hand-written in each folder (``asyncio.sleep`` and ``time.sleep``, ``asyncio.Lock`` and
``threading.Lock``), and is not generated. The same idea as httpcore's unasync.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Dict, List, Tuple

HERE = Path(__file__).resolve().parent
SRC = HERE.parent / "src" / "capsulate" / "_async"
DST = HERE.parent / "src" / "capsulate" / "_sync"
#: Hand-written in both folders.
SKIP = {"__init__.py", "_io.py"}

#: Words of the documentation that name the asyncio client.
PHRASES: List[Tuple[str, str]] = [
    ("The asyncio client", "The blocking client"),
    ("with awaitable calls", "with blocking calls"),
    ("``async with`` destroys", "``with`` destroys"),
]

RULES: List[Tuple[re.Pattern[str], str]] = [
    (re.compile(r"\basync (def|with|for)\b"), r"\1"),
    (re.compile(r"\bawait "), ""),
    (re.compile(r"\b__aenter__\b"), "__enter__"),
    (re.compile(r"\b__aexit__\b"), "__exit__"),
    (re.compile(r"\baclose\b"), "close"),
    (re.compile(r"\bAsync([A-Z]\w*)"), r"\1"),
]

SOURCE_NOTE = re.compile(r"This file is the source of ``capsulate/_sync/(\w+)\.py``(?: \(``\w+``\))?: ``tools/unasync\.py`` writes it\.")


def convert(name: str, text: str) -> str:
    m = SOURCE_NOTE.search(text)
    if not m:
        raise SystemExit(f"{SRC / name}: the module docstring must say which file it is the source of")
    text = SOURCE_NOTE.sub(
        f"Written by ``tools/unasync.py`` from ``capsulate/_async/{name}``: edit that file, not this one.", text
    )
    for old, new in PHRASES:
        text = text.replace(old, new)
    for pattern, repl in RULES:
        text = pattern.sub(repl, text)
    return f"# Written by tools/unasync.py from capsulate/_async/{name}. Do not edit.\n" + text


def render() -> Dict[Path, str]:
    return {DST / p.name: convert(p.name, p.read_text(encoding="utf-8")) for p in sorted(SRC.glob("*.py")) if p.name not in SKIP}


def main(argv: List[str]) -> int:
    out = render()
    stale = [p for p in DST.glob("*.py") if p.name not in SKIP and p not in out]
    if "--check" in argv:
        bad = [p for p, text in out.items() if not p.exists() or p.read_text(encoding="utf-8") != text] + stale
        for p in bad:
            print(f"{p} is not what {SRC} gives: run python tools/unasync.py", file=sys.stderr)
        return 1 if bad else 0
    for p, text in out.items():
        p.write_text(text, encoding="utf-8")
    for p in stale:
        p.unlink()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
