"""A stand-in for Capsulate that runs on this machine: commands run through subprocess, files are files on the local
disk, and every call is recorded. No network and no API key. ``HOME`` of every command is a temporary folder, so the
default workspace (``$HOME/workspace``) lands under pytest's ``tmp_path``."""

from __future__ import annotations

import asyncio
import base64
import os
from pathlib import Path
from typing import Any, Optional, Sequence

from capsulate import CapsulateError


def not_found(what: str = "not found") -> CapsulateError:
    return CapsulateError(what, status=404, body={"error": "not_found"})


class FakeCapsule:
    def __init__(self, capsule_id: str, home: Path, *, status: str = "ACTIVE") -> None:
        self.id = capsule_id
        self.status = status
        self.home = home
        self.calls: list[tuple[str, Any]] = []
        self.destroyed = False
        self.resumed = False
        #: Set to make the next exec, read or write fail like the API would.
        self.fail_exec: Optional[CapsulateError] = None
        self.fail_read: Optional[CapsulateError] = None
        self.fail_destroy: Optional[CapsulateError] = None
        self.fail_refresh: Optional[CapsulateError] = None
        self.truncate_reads = False

    # ---- lifecycle ----

    async def refresh(self) -> "FakeCapsule":
        self.calls.append(("refresh", None))
        if self.fail_refresh is not None:
            raise self.fail_refresh
        return self

    async def wait_until_active(self, *, timeout: float = 120.0, interval: float = 2.0) -> "FakeCapsule":
        self.calls.append(("wait_until_active", timeout))
        if self.status == "STARTING":
            self.status = "ACTIVE"
        if self.status != "ACTIVE":
            raise CapsulateError(f"capsule {self.id} is {self.status}", status=0)
        return self

    async def resume(self) -> Any:
        self.calls.append(("resume", None))
        self.resumed = True
        self.status = "ACTIVE"
        return {}

    async def destroy(self) -> Any:
        self.calls.append(("destroy", None))
        if self.fail_destroy is not None:
            raise self.fail_destroy
        self.destroyed = True
        self.status = "DESTROYED"
        return {}

    # ---- commands ----

    async def exec(
        self, cmd: Sequence[str], *, stdin: Optional[str] = None, cwd: Optional[str] = None, timeout_sec: Optional[int] = None
    ) -> dict[str, Any]:
        argv = list(cmd)
        self.calls.append(("exec", {"argv": argv, "cwd": cwd, "timeout_sec": timeout_sec}))
        if self.fail_exec is not None:
            err, self.fail_exec = self.fail_exec, None
            raise err
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(self.home), "LANG": "C.UTF-8"}
        proc = await asyncio.create_subprocess_exec(
            *argv,
            cwd=cwd,
            env=env,
            stdin=asyncio.subprocess.PIPE if stdin is not None else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            out, err = await asyncio.wait_for(
                proc.communicate(stdin.encode() if stdin is not None else None), timeout=timeout_sec or 30
            )
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            return {"stdout": "", "stderr": "", "exitCode": -1, "timedOut": True}
        return {
            "stdout": out.decode("utf-8", errors="replace"),
            "stderr": err.decode("utf-8", errors="replace"),
            "exitCode": proc.returncode,
            "durationMs": 1,
        }

    # ---- files ----

    async def read_file(self, path: str, *, max_bytes: Optional[int] = None) -> dict[str, Any]:
        self.calls.append(("read_file", path))
        if self.fail_read is not None:
            err, self.fail_read = self.fail_read, None
            raise err
        p = Path(path)
        if not p.is_file():
            raise CapsulateError(f"read {path}: no such file", status=400, body={"error": "read_failed"})
        data = p.read_bytes()
        return {
            "path": path,
            "contentB64": base64.b64encode(data).decode(),
            "size": len(data),
            "truncated": self.truncate_reads,
        }

    async def write_file(self, path: str, content: Any, *, mode: Optional[str] = None, already_base64: bool = False) -> dict[str, Any]:
        data = content.encode() if isinstance(content, str) else bytes(content)
        self.calls.append(("write_file", {"path": path, "size": len(data), "mode": mode}))
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        if mode is not None:
            p.chmod(int(mode, 8))
        return {"path": path, "size": len(data)}

    def exec_argvs(self) -> list[list[str]]:
        return [c[1]["argv"] for c in self.calls if c[0] == "exec"]


class FakeCapsules:
    def __init__(self, owner: "FakeCapsulate") -> None:
        self._o = owner

    async def launch(
        self, template: str, *, size: Optional[str] = None, region: Optional[str] = None, wait_timeout: float = 120.0
    ) -> FakeCapsule:
        self._o.launches.append({"template": template, "size": size, "region": region, "wait_timeout": wait_timeout})
        self._o.counter += 1
        capsule_id = f"cap-{self._o.counter}"
        home = self._o.root / capsule_id / "home"
        home.mkdir(parents=True)
        capsule = FakeCapsule(capsule_id, home)
        self._o.by_id[capsule_id] = capsule
        return capsule

    async def get(self, capsule_id: str) -> FakeCapsule:
        self._o.gets.append(capsule_id)
        capsule = self._o.by_id.get(capsule_id)
        if capsule is None or capsule.destroyed:
            raise not_found(f"capsule {capsule_id} not found")
        return capsule


class FakeCapsulate:
    """Shaped like ``capsulate.AsyncCapsulate``: ``capsules.launch``, ``capsules.get`` and ``aclose``."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.counter = 0
        self.by_id: dict[str, FakeCapsule] = {}
        self.launches: list[dict[str, Any]] = []
        self.gets: list[str] = []
        self.closed = False
        self.capsules = FakeCapsules(self)

    async def aclose(self) -> None:
        self.closed = True
