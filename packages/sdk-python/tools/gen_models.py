"""Write ``src/capsulate/models.py``: the API's answers as TypedDicts, from ``docs/api/openapi.yaml``.

    python tools/gen_models.py            # write the file
    python tools/gen_models.py --check    # exit 1 when the file differs from what the spec gives

Every schema in ``components.schemas`` becomes a TypedDict (an enum of strings a ``Literal``), and so does every
answer the spec writes inline for a call the SDK makes (``INLINE``). A key the spec lists as required is required
in the TypedDict; every other key may be missing. Answers stay plain dicts at runtime: the models are for type
checkers and editors, so a field the API adds later never breaks a program. Needs PyYAML (the ``dev`` extra).
"""

from __future__ import annotations

import keyword
import re
import sys
import textwrap
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import yaml  # type: ignore[import-untyped]

HERE = Path(__file__).resolve().parent
PACKAGE = HERE.parent
SPEC = PACKAGE.parent.parent / "docs" / "api" / "openapi.yaml"
OUT = PACKAGE / "src" / "capsulate" / "models.py"

#: Answers written inline in the spec, by (method, path, status): the model each gets.
INLINE: Dict[Tuple[str, str, str], str] = {
    ("post", "/sessions", "202"): "LaunchPending",
    ("post", "/sessions/{sessionId}/ui_tree", "200"): "UITreeResult",
    ("post", "/sessions/{sessionId}/find_element", "200"): "FindElementResult",
    ("post", "/sessions/{sessionId}/wait_element", "200"): "WaitElementResult",
    ("post", "/sessions/{sessionId}/browser/{verb}", "200"): "BrowserResult",
    ("post", "/sessions/{sessionId}/actions", "200"): "RunActionsResult",
    ("post", "/sessions/{sessionId}/clipboard", "200"): "ClipboardResult",
    ("post", "/sessions/{sessionId}/windows", "200"): "WindowListResult",
    ("post", "/sessions/{sessionId}/pixel", "200"): "PixelResult",
    ("post", "/sessions/{sessionId}/ocr", "200"): "OCRResult",
    ("get", "/sessions/{sessionId}/trace", "200"): "TraceResult",
    ("get", "/recordings/policy", "200"): "RecordingPolicy",
    ("get", "/limits", "200"): "Limits",
    ("get", "/sessions/{sessionId}/control/wait", "200"): "ControlWaitResult",
    ("post", "/teams/{teamId}/webhooks/{webhookId}/test", "200"): "WebhookTestResult",
    ("post", "/lessons/{lessonId}/notes", "200"): "LessonNoteResult",
    ("get", "/lessons/{lessonId}/events", "200"): "LessonEventPage",
    ("post", "/lessons/{lessonId}/audio", "200"): "LessonAudioResult",
}

#: Names for objects written inside another schema, by "<Model>.<field>" ("[]" for an array's items); others are
#: named <Model><Field>.
NESTED: Dict[str, str] = {
    "TraceResult.events[]": "TraceEvent",
    "OCRResult.words[]": "OCRWord",
    "RunResult.recordings[]": "RunRecording",
}

#: Fields the SDK itself adds to an answer, with their Python type.
EXTRA: Dict[str, Dict[str, str]] = {
    "ExecResult": {"timedOut": "bool", "outputDir": "str"},
    "AudioCaptureResult": {"wav_bytes": "bytes"},
}

HEADER = '''"""The API's answers as TypedDicts. Written by tools/gen_models.py from docs/api/openapi.yaml: do not edit.

Answers are plain dicts at runtime; these types tell an editor and a type checker which keys to expect. A key the
API documents as always present is required here; any other key may be missing, so read it with ``.get()``.
"""

# fmt: off
# ruff: noqa: E501

from __future__ import annotations

from typing import Any, Dict, List, Literal, TypedDict, Union
'''


def pascal(name: str) -> str:
    return "".join(p[:1].upper() + p[1:] for p in re.split(r"[^A-Za-z0-9]+", name) if p)


def ident(key: str) -> bool:
    return key.isidentifier() and not keyword.iskeyword(key)


def comment(text: str, indent: str) -> List[str]:
    text = " ".join(str(text).split())
    return [f"{indent}#: {line}" for line in textwrap.wrap(text, 112 - len(indent))]


class Gen:
    def __init__(self, spec: Dict[str, Any]) -> None:
        self.spec = spec
        self.schemas: Dict[str, Any] = spec["components"]["schemas"]
        self.aliases: List[str] = []
        self.classes: List[str] = []
        self.done: Set[str] = set()

    # ---- types ----

    def ref(self, s: Dict[str, Any]) -> str:
        return str(s["$ref"]).rsplit("/", 1)[-1]

    def typ(self, s: Any, where: str) -> str:
        """The Python type of a schema; an inline object becomes a model named from ``where``."""
        if not isinstance(s, dict):
            return "Any"
        t = self._typ(s, where)
        return f"Union[{t}, None]" if s.get("nullable") and t != "Any" else t

    def _typ(self, s: Dict[str, Any], where: str) -> str:
        if "$ref" in s:
            return self.ref(s)
        if "allOf" in s:
            parts = s["allOf"]
            if len(parts) == 1:
                return self.typ(parts[0], where)
            return self.model(self.name(where), s)
        for k in ("oneOf", "anyOf"):
            if k in s:
                opts = [self.typ(o, f"{where}{i}") for i, o in enumerate(s[k])]
                uniq = list(dict.fromkeys(opts))
                return uniq[0] if len(uniq) == 1 else f"Union[{', '.join(uniq)}]"
        t = s.get("type")
        if "enum" in s and t in (None, "string"):
            return "Literal[" + ", ".join(repr(str(v)) for v in s["enum"]) + "]"
        if t == "string":
            return "str"
        if t == "integer":
            return "int"
        if t == "number":
            return "float"
        if t == "boolean":
            return "bool"
        if t == "array":
            return f"List[{self.typ(s.get('items'), where + '[]')}]"
        if t == "object" or "properties" in s or "additionalProperties" in s:
            if s.get("properties"):
                return self.model(self.name(where), s)
            extra = s.get("additionalProperties")
            if isinstance(extra, dict):
                return f"Dict[str, {self.typ(extra, where + '{}')}]"
            return "Dict[str, Any]"
        return "Any"

    def name(self, where: str) -> str:
        if where in NESTED:
            return NESTED[where]
        model, _, field = where.partition(".")
        return model + pascal(field.replace("[]", "").replace("{}", ""))

    # ---- models ----

    def model(self, name: str, s: Dict[str, Any]) -> str:
        """Write the TypedDict for an object schema (once) and return its name."""
        if name in self.done:
            return name
        self.done.add(name)
        bases: List[str] = []
        props: Dict[str, Any] = {}
        required: Set[str] = set()
        for part in s.get("allOf") or [s]:
            if "$ref" in part:
                base = self.ref(part)
                self.model(base, self.schemas[base])  # a base class is written before the class that extends it
                bases.append(base)
                continue
            props.update(part.get("properties") or {})
            required.update(part.get("required") or [])
        fields = [(k, self.typ(v, f"{name}.{k}"), v if isinstance(v, dict) else {}) for k, v in props.items()]
        fields += [(k, t, {}) for k, t in EXTRA.get(name, {}).items()]
        req = [f for f in fields if f[0] in required]
        opt = [f for f in fields if f[0] not in required]
        doc = s.get("description")
        if req and opt:
            base = f"_{name}Base"
            self.write(base, bases or ["TypedDict"], True, req, None)
            self.write(name, [base], False, opt, doc)
        else:
            self.write(name, bases or ["TypedDict"], bool(req), req or opt, doc)
        return name

    def write(self, name: str, bases: List[str], total: bool, fields: List[Tuple[str, str, Dict[str, Any]]], doc: Optional[str]) -> None:
        odd = [f for f in fields if not ident(f[0])]
        if odd:
            # A key that is not a Python name (such as "from") goes into a functional TypedDict the class extends.
            keys = f"_{name}Keys"
            items = ", ".join(f"{k!r}: {t!r}" for k, t, _ in odd)
            self.classes.append(f"{keys} = TypedDict({keys!r}, {{{items}}}, total={total})")
            bases = [b for b in bases if b != "TypedDict"] + [keys]
            fields = [f for f in fields if ident(f[0])]
        head = ", ".join(bases) + ("" if total else ", total=False")
        lines = [f"class {name}({head}):"]
        if doc:
            lines.append('    """' + "\n    ".join(textwrap.wrap(" ".join(str(doc).split()).replace('"""', "'''"), 108)) + '"""')
            if fields:
                lines.append("")
        for k, t, s in fields:
            if s.get("description"):
                lines += comment(s["description"], "    ")
            lines.append(f"    {k}: {t}")
        if not fields and not doc:
            lines.append("    pass")
        self.classes.append("\n".join(lines))

    def alias(self, name: str, s: Dict[str, Any]) -> None:
        lines = comment(s["description"], "") if s.get("description") else []
        lines.append(f"{name} = {self.typ(s, name)}")
        self.aliases.append("\n".join(lines))

    # ---- the file ----

    def run(self) -> str:
        for name, s in self.schemas.items():
            is_object = s.get("type") == "object" or "properties" in s or "allOf" in s
            if is_object and (s.get("properties") or "allOf" in s):
                self.model(name, s)
            else:
                self.alias(name, s)
        for (method, path, status), name in INLINE.items():
            schema = self.spec["paths"][path][method]["responses"][status]["content"]["application/json"]["schema"]
            self.model(name, schema)
        names = sorted(n for n in self.done if not n.startswith("_")) + sorted(
            a.split(" = ", 1)[0].splitlines()[-1] for a in self.aliases
        )
        body = "\n\n".join(self.aliases) + "\n\n\n" + "\n\n\n".join(self.classes)
        exports = "__all__ = [\n" + "".join(f"    {n!r},\n" for n in sorted(set(names))) + "]\n"
        return HEADER + "\n" + body + "\n\n\n" + exports


def render() -> str:
    spec = yaml.safe_load(SPEC.read_text(encoding="utf-8"))
    return Gen(spec).run()


def main(argv: List[str]) -> int:
    text = render()
    if "--check" in argv:
        if OUT.read_text(encoding="utf-8") != text:
            print(f"{OUT} is not what {SPEC} gives: run python tools/gen_models.py", file=sys.stderr)
            return 1
        return 0
    OUT.write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
