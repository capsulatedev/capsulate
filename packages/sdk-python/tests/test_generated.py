"""The generated files are what their generators give, the package type-checks, and the two clients and the
TypeScript SDK offer the same calls."""

import inspect
import re
import subprocess
import sys
from pathlib import Path

import pytest

import capsulate
from capsulate._async import capsule as acapsule
from capsulate._async import client as aclient
from capsulate._async import resources as aresources
from capsulate._async import skills as askills
from capsulate._async import surfaces as asurfaces
from capsulate._sync import capsule, client, resources, skills, surfaces

ROOT = Path(__file__).resolve().parents[1]
TS = ROOT.parent / "sdk" / "src"
SPEC = ROOT.parents[1] / "docs" / "api" / "openapi.yaml"


def run_tool(*args):
    return subprocess.run([sys.executable, *args], cwd=ROOT, capture_output=True, text=True)


def test_the_blocking_client_is_what_unasync_writes_from_the_async_one():
    r = run_tool("tools/unasync.py", "--check")
    assert r.returncode == 0, r.stderr


def test_the_models_are_what_the_openapi_document_gives():
    pytest.importorskip("yaml")
    if not SPEC.exists():
        pytest.skip("docs/api/openapi.yaml is not beside this package")
    r = run_tool("tools/gen_models.py", "--check")
    assert r.returncode == 0, r.stderr


def test_the_package_type_checks_strictly(tmp_path):
    api = pytest.importorskip("mypy.api")
    out, err, code = api.run(["--strict", "--cache-dir", str(tmp_path), str(ROOT / "src" / "capsulate")])
    assert code == 0, out + err


PAIRS = [
    (aclient.AsyncCapsulate, client.Capsulate),
    (aclient.AsyncCapsules, client.Capsules),
    (acapsule.AsyncCapsule, capsule.Capsule),
    (asurfaces.AsyncBrowser, surfaces.Browser),
    (asurfaces.AsyncPhone, surfaces.Phone),
    (askills.AsyncSkills, skills.Skills),
    (askills.AsyncRuns, skills.Runs),
    (askills.AsyncLessons, skills.Lessons),
    (askills.AsyncInbox, skills.Inbox),
    *[(getattr(aresources, n), getattr(resources, n[5:])) for n in aresources.__all__],
]


@pytest.mark.parametrize("a, s", PAIRS, ids=[s.__name__ for _, s in PAIRS])
def test_both_clients_have_the_same_methods(a, s):
    blocking = {"__aenter__": "__enter__", "__aexit__": "__exit__", "aclose": "close"}

    def public(cls):
        keep = ("__enter__", "__exit__", "__aenter__", "__aexit__")
        return {blocking.get(n, n): m for n, m in vars(cls).items() if not n.startswith("_") or n in keep}

    am, sm = public(a), public(s)
    assert set(am) == set(sm)
    for name, fn in am.items():
        if inspect.isfunction(fn):
            assert inspect.iscoroutinefunction(fn) != inspect.iscoroutinefunction(sm[name]) or name in ("attach", "url"), name
            assert list(inspect.signature(fn).parameters) == list(inspect.signature(sm[name]).parameters), name


def test_the_package_exports_both_clients():
    for name in capsulate.__all__:
        assert hasattr(capsulate, name), name
    assert capsulate.Capsule is capsule.Capsule and capsulate.AsyncCapsule is acapsule.AsyncCapsule


# ---- parity with the TypeScript SDK ----

#: TypeScript class -> the Python classes that carry its calls. The TypeScript SDK also has id-first forms of every
#: capsule call on ``cap.capsules`` (``capsules.exec(id, ...)``); in Python they live on the handle
#: (``cap.capsules.attach(id).exec(...)``).
TS_CLASSES = {
    ("capsule.ts", "Capsule"): [capsule.Capsule],
    ("browser.ts", "Browser"): [surfaces.Browser],
    ("phone.ts", "Phone"): [surfaces.Phone],
    ("resources/capsules.ts", "Capsules"): [client.Capsules, capsule.Capsule],
    ("resources/skills.ts", "Skills"): [skills.Skills],
    ("resources/runs.ts", "Runs"): [skills.Runs],
    ("resources/lessons.ts", "Lessons"): [skills.Lessons],
    ("resources/inbox.ts", "Inbox"): [skills.Inbox],
    ("resources/account.ts", "Teams"): [resources.Teams],
    ("resources/account.ts", "Billing"): [resources.Billing],
    ("resources/account.ts", "ApiKeys"): [resources.ApiKeys],
    ("resources/catalog.ts", "Catalog"): [resources.Catalog],
    ("resources/catalog.ts", "Bundles"): [resources.Bundles],
    ("resources/catalog.ts", "Templates"): [resources.Templates],
    ("resources/volumes.ts", "Volumes"): [resources.Volumes, capsule.Capsule],
    ("resources/sharing.ts", "Sharing"): [resources.Sharing, capsule.Capsule],
    ("resources/sharing.ts", "Ports"): [capsule.Capsule],
    ("resources/snapshots.ts", "Snapshots"): [capsule.Capsule],
    ("resources/recordings.ts", "TeamRecordings"): [resources.TeamRecordings],
    ("resources/recordings.ts", "Recordings"): [capsule.Capsule],
    ("resources/demos.ts", "Demos"): [resources.Demos],
    ("resources/webhooks.ts", "Webhooks"): [resources.Webhooks],
}

#: Where the Python name is not the TypeScript name in snake_case (the 0.1.0 names, kept).
RENAMED = {
    ("Capsule", "clipboardGet"): "clipboard",
    ("Capsule", "clipboardSet"): "set_clipboard",
    ("Capsule", "windowList"): "windows",
    ("Capsule", "windowFocus"): "focus_window",
    ("Capsule", "readFileText"): "read_text",
    ("Capsule", "listCheckpoints"): "checkpoints",
    ("Capsules", "clipboardGet"): "clipboard",
    ("Capsules", "clipboardSet"): "set_clipboard",
    ("Capsules", "windowList"): "windows",
    ("Capsules", "windowFocus"): "focus_window",
    ("Capsules", "readFileText"): "read_text",
    ("Capsules", "listCheckpoints"): "checkpoints",
    ("Volumes", "listForCapsule"): "volumes",
    ("Sharing", "removeGuest"): "remove",
    ("Sharing", "setGuestPermission"): "set_permission",
    ("Ports", "forward"): "forward_port",
    ("Ports", "remove"): "remove_port",
    ("Snapshots", "list"): "snapshots",
    ("Snapshots", "create"): "snapshot",
    ("Snapshots", "delete"): "delete_snapshot",
    ("Recordings", "list"): "recordings",
    ("Recordings", "start"): "start_recording",
    ("Recordings", "stop"): "stop_recording",
    ("Recordings", "status"): "recording_status",
    ("Recordings", "download"): "download_recording",
    ("Recordings", "downloadBytes"): "download_recording",
}
#: Not ported, on purpose.
SKIPPED = {
    ("Ports", "list"),  # the forwarded ports come with the capsule: ``refresh()``, then ``data["ports"]``
}


def ts_methods(file: str, cls: str):
    text = (TS / file).read_text(encoding="utf-8")
    m = re.search(r"export class " + cls + r"\b[^{]*\{(.*?)\n\}", text, re.S)
    assert m, f"{file}: class {cls}"
    names = set(re.findall(r"^  (?:async |get |static )?([a-z]\w*)\s*[(<]", m.group(1), re.M))
    return names - {"constructor"}


def snake(name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def test_every_call_of_the_typescript_sdk_has_a_python_twin():
    if not TS.exists():
        pytest.skip("the TypeScript SDK is not beside this package")
    missing = []
    for (file, cls), targets in TS_CLASSES.items():
        for name in sorted(ts_methods(file, cls)):
            if (cls, name) in SKIPPED:
                continue
            options = {snake(name), snake(name) + "_", RENAMED.get((cls, name), "")}
            if not any(o and hasattr(t, o) for o in options for t in targets):
                missing.append(f"{cls}.{name}")
    assert missing == [], "port these from the TypeScript SDK: " + ", ".join(missing)
