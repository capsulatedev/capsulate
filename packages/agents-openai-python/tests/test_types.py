"""The package type-checks strictly, so the release workflow (which runs only pytest) checks it too, as CI does."""

from __future__ import annotations

from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


def test_the_package_type_checks_strictly(tmp_path: Path) -> None:
    api = pytest.importorskip("mypy.api")
    out, err, code = api.run(["--strict", "--cache-dir", str(tmp_path), str(ROOT / "src" / "capsulate_openai_agents")])
    assert code == 0, out + err


def test_the_version_is_a_release_version() -> None:
    import re

    import capsulate_openai_agents

    assert re.fullmatch(r"\d+\.\d+\.\d+(rc\d+)?", capsulate_openai_agents.__version__)
