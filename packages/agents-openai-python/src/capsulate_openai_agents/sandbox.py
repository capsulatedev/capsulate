"""Capsulate as a sandbox for the OpenAI Agents SDK (``agents.sandbox``).

A ``SandboxAgent`` gets a real Linux computer on Capsulate: commands run through the capsule's exec API, files go
through its files API, and the workspace is saved and restored as a tar archive. The capsule is destroyed when the
session closes, so an agent that forgets to clean up does not keep a Free plan's one capsule busy.

::

    from agents import RunConfig, Runner
    from agents.sandbox import SandboxAgent, SandboxRunConfig
    from capsulate_openai_agents import CapsulateSandboxClient, CapsulateSandboxClientOptions

    async with CapsulateSandboxClient() as client:  # CAPSULATE_API_KEY from the environment
        agent = SandboxAgent(name="coder", instructions="...")
        result = await Runner.run(
            agent,
            "Write fizzbuzz.py and run it",
            run_config=RunConfig(
                sandbox=SandboxRunConfig(client=client, options=CapsulateSandboxClientOptions(size="1c2g"))
            ),
        )
"""

from __future__ import annotations

import asyncio
import base64
import io
import logging
import math
import shlex
import uuid
from pathlib import Path
from typing import Any, Literal

from agents.sandbox.errors import (
    ExecTimeoutError,
    ExecTransportError,
    WorkspaceArchiveReadError,
    WorkspaceArchiveWriteError,
    WorkspaceReadNotFoundError,
    WorkspaceStartError,
    WorkspaceWriteTypeError,
)
from agents.sandbox.manifest import Manifest
from agents.sandbox.session import SandboxSession, SandboxSessionState
from agents.sandbox.session.base_sandbox_session import BaseSandboxSession
from agents.sandbox.session.dependencies import Dependencies
from agents.sandbox.session.manager import Instrumentation
from agents.sandbox.session.sandbox_client import BaseSandboxClient, BaseSandboxClientOptions
from agents.sandbox.session.tar_workspace import shell_tar_exclude_args
from agents.sandbox.snapshot import SnapshotBase, SnapshotSpec, resolve_snapshot
from agents.sandbox.types import ExecResult, User
from agents.sandbox.util.tar_utils import (
    UnsafeTarMemberError,
    prepare_tar_bytes_for_hydration,
    validate_tar_bytes,
)
from agents.sandbox.workspace_paths import coerce_posix_path, posix_path_as_path, sandbox_path_str
from capsulate import AsyncCapsulate, CapsulateError
from capsulate._async.capsule import AsyncCapsule

logger = logging.getLogger(__name__)

BACKEND_ID = "capsulate"
DEFAULT_TEMPLATE = "ubuntu-22.04-headless"
#: A capsule's exec runs at most this long (the API's limit); a longer or unbounded SDK timeout is capped here.
EXEC_TIMEOUT_MAX_S = 600
#: The files API reads and writes at most 32 MiB in one call; a bigger file or workspace archive is refused clearly.
FILE_MAX_BYTES = 32 << 20
_RETRYABLE_STATUS = {0, 429, 500, 502, 503, 504}
_TERMINAL = {"DESTROYING", "DESTROYED", "ERROR"}

# Make the workspace root, as the exec user, or with sudo for a root outside the user's reach (desktop images run
# exec as an unprivileged user; /workspace needs root to create).
_PREPARE_ROOT_SCRIPT = (
    'mkdir -p -- "$1" 2>/dev/null && [ -w "$1" ] && exit 0; '
    'sudo -n mkdir -p -- "$1" && sudo -n chown "$(id -u):$(id -g)" -- "$1"'
)
# Hand a file the API wrote (as root) to the exec user, so the agent can change it. Files under /home/<user>/ are
# written as that user already.
_HAND_OVER_SCRIPT = '[ "$(id -u)" = 0 ] && exit 0; sudo -n chown "$(id -u):$(id -g)" -- "$1" 2>/dev/null || true'
_REMOVE_SCRIPT = 'rm -f -- "$1" 2>/dev/null || sudo -n rm -f -- "$1" 2>/dev/null || true'


class CapsulateSandboxClientOptions(BaseSandboxClientOptions):
    """What capsule to launch for a session.

    ``template`` is a Capsulate template id or alias (``ubuntu-22.04-headless`` by default; a Linux desktop works the
    same way). ``size`` is like ``"1c2g"`` or ``"2c4g"`` (the plan's default when None), ``region`` like ``"hel1"``.
    ``env_vars`` are set for every command. ``launch_timeout_s`` bounds the wait for the capsule to be ACTIVE.
    """

    type: Literal["capsulate"] = "capsulate"
    template: str = DEFAULT_TEMPLATE
    size: str | None = None
    region: str | None = None
    env_vars: dict[str, str] | None = None
    launch_timeout_s: float = 180.0


class CapsulateSandboxSessionState(SandboxSessionState):
    """What a session needs to reattach to its capsule, or to launch a like one and restore the workspace."""

    type: Literal["capsulate"] = "capsulate"
    capsule_id: str
    template: str = DEFAULT_TEMPLATE
    size: str | None = None
    region: str | None = None
    base_env_vars: dict[str, str] = {}
    launch_timeout_s: float = 180.0


def _transport_error(command: tuple[str | Path, ...], error: CapsulateError) -> ExecTransportError:
    return ExecTransportError(
        command=command,
        context={"backend": BACKEND_ID, "http_status": error.status},
        cause=error,
        message=f"Capsulate exec failed: {error}",
        retryable=error.status in _RETRYABLE_STATUS,
    )


def _as_bytes(payload: Any, path: Path) -> bytes:
    if isinstance(payload, str):
        return payload.encode("utf-8")
    if isinstance(payload, (bytes, bytearray, memoryview)):
        return bytes(payload)
    raise WorkspaceWriteTypeError(path=path, actual_type=type(payload).__name__)


class CapsulateSandboxSession(BaseSandboxSession):
    """One SDK session on one capsule."""

    state: CapsulateSandboxSessionState

    def __init__(self, *, state: CapsulateSandboxSessionState, capsule: AsyncCapsule) -> None:
        self.state = state
        self._capsule = capsule
        self._root_made = state.workspace_root_ready
        self._exec_uid: str | None = None

    @property
    def capsule(self) -> AsyncCapsule:
        """The Capsulate handle, for what the SDK has no verb for (screenshots, a console link, a checkpoint)."""
        return self._capsule

    @property
    def capsule_id(self) -> str:
        return self.state.capsule_id

    # ---- lifecycle ----

    async def _shutdown_backend(self) -> None:
        try:
            await self._capsule.destroy()
        except CapsulateError as e:
            if not e.is_not_found:
                logger.warning("Capsulate: destroying capsule %s failed: %s", self.state.capsule_id, e)

    async def _prepare_backend_workspace(self) -> None:
        root = sandbox_path_str(self.state.manifest.root)
        result = await self._raw_exec(["/bin/sh", "-c", _PREPARE_ROOT_SCRIPT, "sh", root], timeout_sec=60, in_root=False)
        if int(result.get("exitCode", -1)) != 0:
            raise WorkspaceStartError(
                path=Path(root),
                context={"backend": BACKEND_ID, "reason": "workspace_root_setup_failed", "stderr": result.get("stderr", "")},
                message=f"failed to start session: cannot make the workspace root {root} in capsule {self.state.capsule_id}",
            )
        self._root_made = True

    async def running(self) -> bool:
        try:
            await self._capsule.refresh()
        except CapsulateError:
            return False
        return self._capsule.status == "ACTIVE"

    async def _validate_path_access(self, path: Path | str, *, for_write: bool = False) -> Path:
        return await self._validate_remote_path_access(path, for_write=for_write)

    # ---- commands ----

    async def _env(self) -> dict[str, str]:
        manifest_envs = await self.state.manifest.environment.resolve()
        return {**self.state.base_env_vars, **manifest_envs}

    @staticmethod
    def _timeout_sec(timeout: float | None) -> int:
        if timeout is None:
            return EXEC_TIMEOUT_MAX_S
        return max(1, min(EXEC_TIMEOUT_MAX_S, math.ceil(timeout)))

    async def _raw_exec(self, argv: list[str], *, timeout_sec: int, in_root: bool = True) -> dict[str, Any]:
        cwd = sandbox_path_str(self.state.manifest.root) if in_root and self._root_made else None
        res = await self._capsule.exec(argv, cwd=cwd, timeout_sec=timeout_sec)
        return dict(res)

    async def _exec_internal(self, *command: str | Path, timeout: float | None = None) -> ExecResult:
        argv = [str(c) for c in command]
        envs = await self._env()
        if envs:
            argv = ["env", "--", *(f"{k}={v}" for k, v in envs.items()), *argv]
        timeout_sec = self._timeout_sec(timeout)
        try:
            res = await self._raw_exec(argv, timeout_sec=timeout_sec)
        except CapsulateError as e:
            raise _transport_error(command, e) from e
        except asyncio.TimeoutError as e:
            raise ExecTimeoutError(command=command, timeout_s=timeout, cause=e) from e
        if res.get("timedOut"):
            raise ExecTimeoutError(command=command, timeout_s=timeout, context={"backend": BACKEND_ID, "timeout_sec": timeout_sec})
        return ExecResult(
            stdout=str(res.get("stdout") or "").encode("utf-8", errors="replace"),
            stderr=str(res.get("stderr") or "").encode("utf-8", errors="replace"),
            exit_code=int(res.get("exitCode", -1)),
        )

    # ---- files ----

    async def _exists(self, path: str) -> bool | None:
        try:
            res = await self._raw_exec(["test", "-e", path], timeout_sec=30, in_root=False)
        except CapsulateError:
            return None
        return int(res.get("exitCode", -1)) == 0

    async def _read_bytes(self, path: str, error_path: Path) -> bytes:
        try:
            res = await self._capsule.read_file(path)
        except CapsulateError as e:
            if e.is_not_found or await self._exists(path) is False:
                raise WorkspaceReadNotFoundError(path=error_path, cause=e) from e
            raise WorkspaceArchiveReadError(path=error_path, cause=e, retryable=e.status in _RETRYABLE_STATUS) from e
        if res.get("truncated"):
            raise WorkspaceArchiveReadError(
                path=error_path,
                context={"backend": BACKEND_ID, "reason": "file_too_large", "limit_bytes": FILE_MAX_BYTES},
                retryable=False,
            )
        return base64.b64decode(res.get("contentB64") or "")

    async def read(self, path: Path | str, *, user: str | User | None = None) -> io.IOBase:
        error_path = posix_path_as_path(coerce_posix_path(path))
        if user is not None:
            workspace_path = await self._check_read_with_exec(path, user=user)
        else:
            workspace_path = await self._validate_path_access(path)
        return io.BytesIO(await self._read_bytes(sandbox_path_str(workspace_path), error_path))

    async def _hand_over(self, path: str) -> None:
        if path.startswith("/home/"):
            return
        await self._raw_exec(["/bin/sh", "-c", _HAND_OVER_SCRIPT, "sh", path], timeout_sec=30, in_root=False)

    async def _write_bytes(self, path: str, payload: bytes, error_path: Path, *, mode: str | None = None) -> None:
        if len(payload) > FILE_MAX_BYTES:
            raise WorkspaceArchiveWriteError(
                path=error_path, context={"backend": BACKEND_ID, "reason": "file_too_large", "limit_bytes": FILE_MAX_BYTES}
            )
        try:
            await self._capsule.write_file(path, payload, mode=mode)
        except CapsulateError as e:
            raise WorkspaceArchiveWriteError(path=error_path, cause=e) from e

    async def write(self, path: Path | str, data: io.IOBase, *, user: str | User | None = None) -> None:
        error_path = posix_path_as_path(coerce_posix_path(path))
        if user is not None:
            await self._check_write_with_exec(path, user=user)
        payload = _as_bytes(data.read(), error_path)
        workspace_path = await self._validate_path_access(path, for_write=True)
        target = sandbox_path_str(workspace_path)
        await self._write_bytes(target, payload, error_path)
        try:
            await self._hand_over(target)
        except CapsulateError as e:
            raise WorkspaceArchiveWriteError(path=error_path, cause=e) from e

    # ---- workspace archive ----

    async def persist_workspace(self) -> io.IOBase:
        root = self._workspace_root_path()
        tar_path = f"/tmp/capsulate-persist-{self.state.session_id.hex}.tar"
        excludes = shell_tar_exclude_args(self._persist_workspace_skip_relpaths())
        # Joined word by word: the quoted paths are kept byte for byte (BUG-204, a root or excluded path may hold two
        # spaces in a row), and no exclude means no empty word.
        tar_cmd = " ".join(["tar", *excludes, "-C", shlex.quote(root.as_posix()), "-cf", shlex.quote(tar_path), "."])
        try:
            res = await self._raw_exec(["/bin/sh", "-c", tar_cmd], timeout_sec=EXEC_TIMEOUT_MAX_S, in_root=False)
            if int(res.get("exitCode", -1)) != 0:
                raise WorkspaceArchiveReadError(
                    path=root, context={"backend": BACKEND_ID, "reason": "tar_failed", "stderr": res.get("stderr", "")}, retryable=False
                )
            raw = await self._read_bytes(tar_path, root)
        except CapsulateError as e:
            raise WorkspaceArchiveReadError(path=root, cause=e, retryable=e.status in _RETRYABLE_STATUS) from e
        finally:
            try:
                await self._raw_exec(["/bin/sh", "-c", _REMOVE_SCRIPT, "sh", tar_path], timeout_sec=30, in_root=False)
            except CapsulateError:
                pass
        return io.BytesIO(raw)

    async def hydrate_workspace(self, data: io.IOBase) -> None:
        root = self._workspace_root_path()
        tar_path = f"/tmp/capsulate-hydrate-{self.state.session_id.hex}.tar"
        payload = _as_bytes(data.read(), Path(tar_path))
        try:
            validate_tar_bytes(payload, allow_external_symlink_targets=False)
        except UnsafeTarMemberError as e:
            raise WorkspaceArchiveWriteError(
                path=root, context={"reason": "unsafe_or_invalid_tar", "member": e.member, "detail": str(e)}, cause=e
            ) from e
        payload = prepare_tar_bytes_for_hydration(payload)
        try:
            if not self._root_made:
                await self._prepare_backend_workspace()
            await self._write_bytes(tar_path, payload, root, mode="0644")
            res = await self._raw_exec(
                ["tar", "-C", root.as_posix(), "-xf", tar_path], timeout_sec=EXEC_TIMEOUT_MAX_S, in_root=False
            )
            if int(res.get("exitCode", -1)) != 0:
                raise WorkspaceArchiveWriteError(
                    path=root, context={"backend": BACKEND_ID, "reason": "tar_extract_failed", "stderr": res.get("stderr", "")}
                )
        except CapsulateError as e:
            raise WorkspaceArchiveWriteError(path=root, cause=e) from e
        finally:
            try:
                await self._raw_exec(["/bin/sh", "-c", _REMOVE_SCRIPT, "sh", tar_path], timeout_sec=30, in_root=False)
            except CapsulateError:
                pass


def capsule_of(session: BaseSandboxSession) -> AsyncCapsule:
    """The Capsulate handle behind a session from ``CapsulateSandboxClient``, for what the SDK has no verb for: a
    screenshot, a console link a person can watch, a checkpoint. Accepts the SDK's session wrapper or our own."""
    inner = getattr(session, "_inner", session)
    if not isinstance(inner, CapsulateSandboxSession):
        raise TypeError(f"not a Capsulate sandbox session: {type(inner).__name__}")
    return inner.capsule


class CapsulateSandboxClient(BaseSandboxClient[CapsulateSandboxClientOptions]):
    """Launches, reattaches and destroys capsules for SDK sessions.

    Credentials as for ``capsulate.AsyncCapsulate`` (``api_key`` or ``CAPSULATE_API_KEY``), or pass a ``client``.
    """

    backend_id = BACKEND_ID
    _instrumentation: Instrumentation

    def __init__(
        self,
        *,
        api_key: str | None = None,
        base_url: str | None = None,
        team_id: str | None = None,
        client: AsyncCapsulate | None = None,
        instrumentation: Instrumentation | None = None,
        dependencies: Dependencies | None = None,
    ) -> None:
        self._own_client = client is None
        self._cap = client if client is not None else AsyncCapsulate(api_key, base_url=base_url, team_id=team_id)
        self._instrumentation = instrumentation if instrumentation is not None else Instrumentation()
        self._dependencies = dependencies

    async def _launch(self, template: str, size: str | None, region: str | None, timeout: float) -> AsyncCapsule:
        return await self._cap.capsules.launch(template, size=size, region=region, wait_timeout=timeout)

    @staticmethod
    async def _home(capsule: AsyncCapsule) -> str:
        res = await capsule.exec(["/bin/sh", "-c", 'printf %s "$HOME"'], timeout_sec=30)
        home = str(res.get("stdout") or "").strip()
        return home if home.startswith("/") and home != "/" else "/root"

    async def create(
        self,
        *,
        snapshot: SnapshotSpec | SnapshotBase | None = None,
        manifest: Manifest | None = None,
        options: CapsulateSandboxClientOptions,
    ) -> SandboxSession:
        if manifest is not None:
            self._validate_manifest_for_create(manifest)
        capsule = await self._launch(options.template, options.size, options.region, options.launch_timeout_s)
        try:
            if manifest is None:
                # The exec user's own folder, so files the API writes there belong to that user too.
                manifest = Manifest(root=f"{await self._home(capsule)}/workspace")
                self._validate_manifest_for_create(manifest)
        except BaseException:
            try:
                await capsule.destroy()
            except CapsulateError:
                pass
            raise
        session_id = uuid.uuid4()
        state = CapsulateSandboxSessionState(
            session_id=session_id,
            manifest=manifest,
            snapshot=resolve_snapshot(snapshot, str(session_id)),
            capsule_id=capsule.id,
            template=options.template,
            size=options.size,
            region=options.region,
            base_env_vars=dict(options.env_vars or {}),
            launch_timeout_s=options.launch_timeout_s,
        )
        return self._wrap_session(CapsulateSandboxSession(state=state, capsule=capsule), instrumentation=self._instrumentation)

    async def delete(self, session: SandboxSession) -> SandboxSession:
        inner = session._inner
        if not isinstance(inner, CapsulateSandboxSession):
            raise TypeError("CapsulateSandboxClient.delete expects a CapsulateSandboxSession")
        try:
            await inner.shutdown()
        except Exception:
            pass
        return session

    async def resume(self, state: SandboxSessionState) -> SandboxSession:
        if not isinstance(state, CapsulateSandboxSessionState):
            raise TypeError("CapsulateSandboxClient.resume expects a CapsulateSandboxSessionState")
        state.assert_path_grants_rebound()
        capsule: AsyncCapsule | None = None
        try:
            found = await self._cap.capsules.get(state.capsule_id)
            if found.status == "SUSPENDED":
                await found.resume()
                await found.refresh()
            if found.status not in _TERMINAL:
                capsule = await found.wait_until_active(timeout=state.launch_timeout_s)
        except CapsulateError as e:
            logger.debug("Capsulate: capsule %s cannot be reattached (%s); launching a new one", state.capsule_id, e)
        reattached = capsule is not None
        if capsule is None:
            capsule = await self._launch(state.template, state.size, state.region, state.launch_timeout_s)
            state.capsule_id = capsule.id
            state.workspace_root_ready = False
        inner = CapsulateSandboxSession(state=state, capsule=capsule)
        inner._set_start_state_preserved(reattached, system=reattached)
        return self._wrap_session(inner, instrumentation=self._instrumentation)

    def deserialize_session_state(self, payload: dict[str, object]) -> SandboxSessionState:
        return self._deserialize_session_state_payload(payload, CapsulateSandboxSessionState)

    async def close(self) -> None:
        """Close the HTTP client this sandbox client made (not one passed in)."""
        if self._own_client:
            await self._cap.aclose()

    async def __aenter__(self) -> CapsulateSandboxClient:
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.close()


__all__ = [
    "DEFAULT_TEMPLATE",
    "capsule_of",
    "CapsulateSandboxClient",
    "CapsulateSandboxClientOptions",
    "CapsulateSandboxSession",
    "CapsulateSandboxSessionState",
]
