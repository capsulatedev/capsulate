"""The provider against a local stand-in for Capsulate (tests/fake_capsulate.py): commands run through subprocess and
files are files under pytest's tmp_path. No network and no API key."""

from __future__ import annotations

import io
import tarfile
from pathlib import Path
from typing import Any

import pytest
from agents.sandbox import Manifest
from agents.sandbox.errors import (
    ExecTimeoutError,
    ExecTransportError,
    InvalidManifestPathError,
    WorkspaceArchiveReadError,
    WorkspaceArchiveWriteError,
    WorkspaceReadNotFoundError,
)
from agents.sandbox.manifest import Environment
from agents.sandbox.session import SandboxSession
from capsulate import CapsulateError

from capsulate_openai_agents import (
    DEFAULT_TEMPLATE,
    CapsulateSandboxClient,
    CapsulateSandboxClientOptions,
    CapsulateSandboxSession,
    CapsulateSandboxSessionState,
    capsule_of,
)
from capsulate_openai_agents.sandbox import EXEC_TIMEOUT_MAX_S
from fake_capsulate import FakeCapsulate, not_found


@pytest.fixture
def cap(tmp_path: Path) -> FakeCapsulate:
    return FakeCapsulate(tmp_path / "capsules")


@pytest.fixture
def client(cap: FakeCapsulate) -> CapsulateSandboxClient:
    return CapsulateSandboxClient(client=cap)  # type: ignore[arg-type]


def inner(session: SandboxSession) -> CapsulateSandboxSession:
    s = session._inner
    assert isinstance(s, CapsulateSandboxSession)
    return s


async def started(client: CapsulateSandboxClient, root: Path | None = None, **opts: Any) -> SandboxSession:
    manifest = Manifest(root=str(root)) if root is not None else None
    session = await client.create(manifest=manifest, options=CapsulateSandboxClientOptions(**opts))
    await session.start()
    return session


# ---- create and the workspace root ----


async def test_create_launches_a_capsule_with_the_options(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    session = await client.create(
        manifest=Manifest(root=str(tmp_path / "ws")),
        options=CapsulateSandboxClientOptions(size="2c4g", region="hel1", launch_timeout_s=90),
    )
    assert cap.launches == [{"template": DEFAULT_TEMPLATE, "size": "2c4g", "region": "hel1", "wait_timeout": 90}]
    state = session.state
    assert isinstance(state, CapsulateSandboxSessionState)
    assert state.capsule_id == "cap-1"
    assert (state.size, state.region, state.launch_timeout_s) == ("2c4g", "hel1", 90)
    assert capsule_of(session) is cap.by_id["cap-1"]


async def test_without_a_manifest_the_workspace_is_in_the_command_users_home(client: CapsulateSandboxClient, cap: FakeCapsulate) -> None:
    session = await started(client)
    home = cap.by_id["cap-1"].home
    assert session.state.manifest.root == f"{home}/workspace"
    assert (home / "workspace").is_dir()
    result = await session.exec("pwd")
    assert result.ok()
    assert result.stdout.decode().strip() == f"{home}/workspace"


async def test_a_failed_home_lookup_destroys_the_new_capsule(client: CapsulateSandboxClient, cap: FakeCapsulate) -> None:
    original = cap.capsules.launch

    async def launch_then_break(*args: Any, **kwargs: Any) -> Any:
        capsule = await original(*args, **kwargs)
        capsule.fail_exec = CapsulateError("boom", status=500)
        return capsule

    cap.capsules.launch = launch_then_break  # type: ignore[method-assign]
    with pytest.raises(CapsulateError):
        await client.create(options=CapsulateSandboxClientOptions())
    assert cap.by_id["cap-1"].destroyed


async def test_start_makes_the_manifest_root(client: CapsulateSandboxClient, tmp_path: Path) -> None:
    root = tmp_path / "deep" / "work" / "space"
    await started(client, root)
    assert root.is_dir()


# ---- commands ----


async def test_exec_runs_in_the_workspace_with_both_environments(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    root = tmp_path / "ws"
    session = await client.create(
        manifest=Manifest(root=str(root), environment=Environment(value={"FROM_MANIFEST": "m", "SHARED": "manifest wins"})),
        options=CapsulateSandboxClientOptions(env_vars={"FROM_OPTIONS": "o", "SHARED": "options"}),
    )
    await session.start()
    result = await session.exec('printf "%s|%s|%s|%s" "$PWD" "$FROM_OPTIONS" "$FROM_MANIFEST" "$SHARED"')
    assert result.exit_code == 0, result.stderr
    assert result.stdout.decode() == f"{root}|o|m|manifest wins"
    last = cap.by_id["cap-1"].calls[-1][1]
    assert last["cwd"] == str(root)
    assert last["argv"][:2] == ["env", "--"]


async def test_exec_reports_the_exit_code_and_stderr(client: CapsulateSandboxClient, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    result = await session.exec("echo oops >&2; exit 3")
    assert result.exit_code == 3
    assert result.stderr.decode().strip() == "oops"


async def test_exec_timeouts_are_capped_at_the_api_limit(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    await session.exec("true", timeout=5000)
    await session.exec("true", timeout=0.2)
    await session.exec("true")
    timeouts = [c[1]["timeout_sec"] for c in cap.by_id["cap-1"].calls if c[0] == "exec"][-3:]
    assert timeouts == [EXEC_TIMEOUT_MAX_S, 1, EXEC_TIMEOUT_MAX_S]


async def test_a_command_past_its_timeout_raises_exec_timeout(client: CapsulateSandboxClient, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    with pytest.raises(ExecTimeoutError):
        await session.exec("sleep 5", timeout=1)


async def test_an_api_failure_is_a_transport_error_and_says_if_a_retry_may_help(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    capsule = cap.by_id["cap-1"]
    capsule.fail_exec = CapsulateError("gateway", status=503)
    with pytest.raises(ExecTransportError) as busy:
        await session.exec("true")
    assert busy.value.retryable
    capsule.fail_exec = CapsulateError("refused", status=403)
    with pytest.raises(ExecTransportError) as refused:
        await session.exec("true")
    assert not refused.value.retryable


# ---- files ----


async def test_write_then_read_round_trips_bytes(client: CapsulateSandboxClient, tmp_path: Path) -> None:
    root = tmp_path / "ws"
    session = await started(client, root)
    payload = bytes(range(256)) * 10
    await session.write("data/blob.bin", io.BytesIO(payload))
    assert (root / "data" / "blob.bin").read_bytes() == payload
    got = await session.read("data/blob.bin")
    assert got.read() == payload


async def test_text_written_by_a_command_reads_back(client: CapsulateSandboxClient, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    await session.exec("printf 'hello from the capsule' > note.txt")
    assert (await session.read("note.txt")).read() == b"hello from the capsule"


async def test_reading_a_missing_file_is_not_found(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    with pytest.raises(WorkspaceReadNotFoundError):
        await session.read("missing.txt")
    cap.by_id["cap-1"].fail_read = not_found()
    (tmp_path / "ws" / "there.txt").write_text("x")
    with pytest.raises(WorkspaceReadNotFoundError):
        await session.read("there.txt")


async def test_a_file_over_the_api_limit_is_refused_clearly(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    (tmp_path / "ws" / "big.bin").write_bytes(b"x" * 10)
    cap.by_id["cap-1"].truncate_reads = True
    with pytest.raises(WorkspaceArchiveReadError) as err:
        await session.read("big.bin")
    assert err.value.context["reason"] == "file_too_large"


async def test_paths_outside_the_workspace_are_refused(client: CapsulateSandboxClient, tmp_path: Path) -> None:
    root = tmp_path / "ws"
    session = await started(client, root)
    secret = tmp_path / "secret.txt"
    secret.write_text("not yours")
    with pytest.raises(InvalidManifestPathError):
        await session.read("../secret.txt")
    with pytest.raises(InvalidManifestPathError):
        await session.write("../planted.txt", io.BytesIO(b"x"))
    assert not (tmp_path / "planted.txt").exists()
    # A symlink inside the workspace that points out of it is caught by the check that runs in the capsule.
    (root / "link").symlink_to(secret)
    with pytest.raises(Exception) as err:
        await session.read("link")
    assert not isinstance(err.value, WorkspaceReadNotFoundError)


# ---- saving and restoring the workspace ----


async def test_persist_and_hydrate_move_a_workspace_to_a_new_capsule(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    first = await started(client, tmp_path / "ws1")
    await first.exec("mkdir -p src && printf 'print(42)' > src/main.py && printf 'v1' > VERSION")
    archive = await first.persist_workspace()
    raw = archive.read()
    with tarfile.open(fileobj=io.BytesIO(raw)) as tar:
        names = sorted(n.lstrip("./") for n in tar.getnames())
    assert "src/main.py" in names and "VERSION" in names
    # The temporary archive in the capsule is removed.
    assert not list(Path("/tmp").glob(f"capsulate-persist-{first.state.session_id.hex}*"))

    second = await started(client, tmp_path / "ws2")
    await second.hydrate_workspace(io.BytesIO(raw))
    assert (tmp_path / "ws2" / "src" / "main.py").read_text() == "print(42)"
    result = await second.exec("cat VERSION")
    assert result.stdout == b"v1"
    assert not list(Path("/tmp").glob(f"capsulate-hydrate-{second.state.session_id.hex}*"))


async def test_persist_keeps_double_spaces_in_the_root_and_the_excluded_paths(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    # BUG-204: the tar command once had every double space collapsed, so "my  app" was archived as "my app" (another
    # folder, or a failed tar) and an excluded "cache  dir" was not excluded.
    (tmp_path / "my app").mkdir()
    (tmp_path / "my app" / "WRONG").write_text("the neighbour folder")
    root = tmp_path / "my  app"
    session = await started(client, root)
    await session.exec("mkdir -p 'cache  dir' 'cache dir' && printf 'kept' > 'cache dir/keep' && printf 'skip' > 'cache  dir/drop' && printf 'v1' > VERSION")
    inner(session).register_persist_workspace_skip_path("cache  dir")
    archive = await session.persist_workspace()
    with tarfile.open(fileobj=io.BytesIO(archive.read())) as tar:
        names = sorted(n.removeprefix("./") for n in tar.getnames())
    assert "VERSION" in names and "WRONG" not in names
    assert "cache dir/keep" in names
    assert not [n for n in names if n.startswith("cache  dir")]
    tar_argvs = [a for a in cap.by_id["cap-1"].exec_argvs() if a[:2] == ["/bin/sh", "-c"] and a[2].startswith("tar ")]
    assert tar_argvs and "'" + str(root) + "'" in tar_argvs[-1][2]


async def test_hydrate_refuses_an_archive_that_escapes_the_workspace(client: CapsulateSandboxClient, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        info = tarfile.TarInfo("../escaped.txt")
        info.size = 1
        tar.addfile(info, io.BytesIO(b"x"))
    with pytest.raises(WorkspaceArchiveWriteError):
        await session.hydrate_workspace(io.BytesIO(buf.getvalue()))
    assert not (tmp_path / "escaped.txt").exists()


# ---- resume, delete, state ----


async def test_resume_reattaches_to_a_running_capsule(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    first = await started(client, tmp_path / "ws")
    await first.exec("printf kept > kept.txt")
    payload = first.state.model_dump(mode="json")

    state = client.deserialize_session_state(payload)
    assert isinstance(state, CapsulateSandboxSessionState)
    resumed = await client.resume(state)
    assert len(cap.launches) == 1
    assert capsule_of(resumed) is cap.by_id["cap-1"]
    assert inner(resumed)._workspace_state_preserved_on_start()
    assert inner(resumed)._system_state_preserved_on_start()
    await resumed.start()
    assert (await resumed.exec("cat kept.txt")).stdout == b"kept"


async def test_resume_wakes_a_suspended_capsule(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    first = await started(client, tmp_path / "ws")
    cap.by_id["cap-1"].status = "SUSPENDED"
    resumed = await client.resume(client.deserialize_session_state(first.state.model_dump(mode="json")))
    assert cap.by_id["cap-1"].resumed
    assert capsule_of(resumed) is cap.by_id["cap-1"]
    assert len(cap.launches) == 1


async def test_resume_launches_a_new_capsule_when_the_old_one_is_gone(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    first = await started(client, tmp_path / "ws", size="2c4g")
    payload = first.state.model_dump(mode="json")
    await client.delete(first)
    assert cap.by_id["cap-1"].destroyed

    state = client.deserialize_session_state(payload)
    resumed = await client.resume(state)
    assert [l["size"] for l in cap.launches] == ["2c4g", "2c4g"]
    assert resumed.state.capsule_id == "cap-2"
    assert resumed.state.workspace_root_ready is False
    assert not inner(resumed)._workspace_state_preserved_on_start()
    assert not inner(resumed)._system_state_preserved_on_start()


async def test_delete_destroys_the_capsule_and_a_capsule_already_gone_is_fine(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    cap.by_id["cap-1"].fail_destroy = not_found()
    await client.delete(session)
    assert ("destroy", None) in cap.by_id["cap-1"].calls


async def test_closing_the_session_destroys_the_capsule(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    session = await client.create(manifest=Manifest(root=str(tmp_path / "ws")), options=CapsulateSandboxClientOptions())
    async with session:
        assert (await session.exec("echo hi")).stdout == b"hi\n"
    assert cap.by_id["cap-1"].destroyed


async def test_running_follows_the_capsule_status(client: CapsulateSandboxClient, cap: FakeCapsulate, tmp_path: Path) -> None:
    session = await started(client, tmp_path / "ws")
    capsule = cap.by_id["cap-1"]
    assert await session.running()
    capsule.status = "SUSPENDED"
    assert not await session.running()
    capsule.status = "ACTIVE"
    capsule.fail_refresh = CapsulateError("down", status=0)
    assert not await session.running()


async def test_state_round_trips_through_json(client: CapsulateSandboxClient, tmp_path: Path) -> None:
    session = await client.create(
        manifest=Manifest(root=str(tmp_path / "ws")),
        options=CapsulateSandboxClientOptions(template="ubuntu-22.04-desktop", env_vars={"A": "1"}),
    )
    state = client.deserialize_session_state(session.state.model_dump(mode="json"))
    assert isinstance(state, CapsulateSandboxSessionState)
    assert (state.capsule_id, state.template, state.base_env_vars) == ("cap-1", "ubuntu-22.04-desktop", {"A": "1"})


# ---- the client ----


async def test_capsule_of_refuses_other_sessions() -> None:
    with pytest.raises(TypeError):
        capsule_of(object())  # type: ignore[arg-type]


async def test_a_passed_client_stays_open(cap: FakeCapsulate) -> None:
    async with CapsulateSandboxClient(client=cap):  # type: ignore[arg-type]
        pass
    assert not cap.closed


async def test_options_carry_the_backend_type() -> None:
    assert CapsulateSandboxClientOptions().type == "capsulate"
    assert CapsulateSandboxClient.backend_id == "capsulate"
