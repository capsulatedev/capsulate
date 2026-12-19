"""A capsule handle: one cloud computer and everything you can do in it.

This file is the source of ``capsulate/_sync/capsule.py`` (``Capsule``): ``tools/unasync.py`` writes it. Every
method mirrors the TypeScript SDK and the REST API (``docs/api/openapi.yaml``); the names are snake_case and the
SDK's own waits are in seconds (``timeout``), while a field the API takes keeps its unit (``timeout_ms``).
"""

from __future__ import annotations

import json
from typing import (
    TYPE_CHECKING,
    Any,
    Callable,
    Dict,
    List,
    Mapping,
    Optional,
    Sequence,
    Tuple,
    Union,
)

from .. import _exec as X
from .._http import DEFAULT_CREATE_TIMEOUT, Request, enc
from .._util import ScreenSizeArg, b64, desktop_screen, drop_none, shot, unb64
from ..errors import CapsulateError
from ..models import (
    AskStatus,
    AudioCaptureResult,
    AudioPlayResult,
    ClipboardResult,
    ConsoleLink,
    ControlStatus,
    ControlWaitResult,
    ElementActionResult,
    EnvSetResult,
    ExecResult,
    FileReadResult,
    FileWriteResult,
    FindElementResult,
    GuestInviteResult,
    HandoffResult,
    InputResult,
    Lesson,
    MenusResult,
    OCRResult,
    OpenResult,
    PenResult,
    PixelResult,
    PortForward,
    Recording,
    RecordingStatus,
    RunActionsResult,
    RunChanges,
    RunResult,
    ScreenInfoResult,
    ScreenshotResult,
    ScreenSizeResult,
    SessionUsage,
    Snapshot,
    TouchResult,
    TraceResult,
    UIElement,
    UITreeResult,
    Volume,
    VolumeAttachResult,
    WaitElementResult,
    WaitForResult,
    WindowActionResult,
    WindowListResult,
)
from ..models import Guest as GuestData
from ..types import HandbackResult, RunArtifact, RunReport, RunStep, Selector
from .surfaces import AsyncBrowser, AsyncPhone

if TYPE_CHECKING:  # pragma: no cover
    from .client import AsyncCapsulate

TERMINAL = ("ERROR", "DESTROYED")
#: The capsule's login, which the API gives an API key only in the launch's answer (SEC-151): kept across a refresh.
_CREDENTIALS = ("ephemeralSshKey", "ephemeralSshCert", "ephemeralPassword")


class AsyncCapsule:
    """A capsule, with awaitable calls. ``async with`` destroys it at the end of the block."""

    def __init__(self, client: AsyncCapsulate, data: Mapping[str, Any]) -> None:
        self._c = client
        #: The latest record of the capsule from the API (refresh with ``refresh()``).
        self.data: Dict[str, Any] = dict(data)
        self._sid = str(self.data.get("sessionId") or "")
        if not self._sid:
            raise CapsulateError("the API answered a capsule without a sessionId", status=0, body=dict(data))

    def _p(self, suffix: str = "") -> str:
        return f"/sessions/{enc(self._sid)}{suffix}"

    async def _get(self, suffix: str, query: Optional[Mapping[str, Any]] = None) -> Any:
        return await self._c._send(Request("GET", self._p(suffix), query=query))

    async def _post(self, suffix: str, body: Any = None, *, min_timeout: Optional[float] = None) -> Any:
        return await self._c._send(Request("POST", self._p(suffix), body=body, min_timeout=min_timeout))

    async def _input(self, suffix: str, body: Mapping[str, Any]) -> Any:
        """A call of the computer-use verbs, which name the capsule in the body too."""
        return await self._post(suffix, {"sessionId": self._sid, **body})

    # ---- what the capsule is ----

    @property
    def id(self) -> str:
        return self._sid

    @property
    def status(self) -> Optional[str]:
        """PENDING, PROVISIONING, ACTIVE, SUSPENDED, DESTROYING, DESTROYED or ERROR (as last read)."""
        return self.data.get("status")

    @property
    def template(self) -> Optional[str]:
        return self.data.get("templateId")

    @property
    def size(self) -> Optional[str]:
        return self.data.get("size")

    @property
    def ready(self) -> Optional[Dict[str, Any]]:
        """How ready a capsule that answered before its SSH login is (``exec``, ``ssh``, ``console``, ``error``).
        None means everything works; launch with ``wait_for="ssh"`` to get the capsule only once SSH works."""
        return self.data.get("ready")

    @property
    def result_url(self) -> Optional[str]:
        """The run's result page, which a person opens to see the steps, checks and recording."""
        return self.data.get("resultUrl")

    @property
    def ssh(self) -> Dict[str, Any]:
        """How to reach the capsule over SSH (host, port, user, private key and certificate when issued)."""
        d = self.data
        return drop_none(
            {
                "host": d.get("connectionHost"),
                "port": d.get("connectionPortSsh") or d.get("connectionPort"),
                "username": d.get("ephemeralUsername"),
                "private_key": d.get("ephemeralSshKey"),
                "certificate": d.get("ephemeralSshCert"),
            }
        )

    def __repr__(self) -> str:  # never print a credential
        return f"{type(self).__name__}(id={self._sid!r}, status={self.status!r}, template={self.template!r})"

    # ---- lifecycle ----

    async def refresh(self) -> AsyncCapsule:
        """Read the capsule again. The launch's login stays: the API never gives an API key it again (SEC-151)."""
        before = self.data
        self.data = dict(await self._get(""))
        for f in _CREDENTIALS:
            if not self.data.get(f) and before.get(f):
                self.data[f] = before[f]
        return self

    async def wait_until_active(self, *, timeout: float = 120.0, interval: float = 2.0) -> AsyncCapsule:
        """Poll until the capsule is ACTIVE; raise on ERROR or DESTROYED, or after ``timeout`` seconds."""
        deadline = self._c._clock() + timeout
        while True:
            if self.status == "ACTIVE":
                return self
            if self.status in TERMINAL:
                raise CapsulateError(f"Capsule {self._sid} entered terminal state {self.status}", status=0, body=self.data)
            if self._c._clock() >= deadline:
                raise CapsulateError(f"Timed out waiting for capsule {self._sid} to become ACTIVE", status=0, body=self.data)
            await self._c._sleep(interval)
            await self.refresh()

    async def destroy(self) -> Any:
        """Destroy the capsule (its disk goes with it; snapshots, recordings and its result page stay)."""
        return await self._c._send(Request("DELETE", self._p()))

    async def suspend(self) -> Any:
        return await self._post("/suspend")

    async def resume(self) -> Any:
        """Resume a suspended capsule. A sleeping persistent computer also wakes by itself on the next call to it."""
        return await self._post("/resume")

    async def usage(self) -> SessionUsage:
        """What the capsule has used and cost so far."""
        res: SessionUsage = await self._get("/usage")
        return res

    async def __aenter__(self) -> AsyncCapsule:
        return self

    async def __aexit__(self, *exc: Any) -> None:
        try:
            await self.destroy()
        except CapsulateError as e:
            if not e.is_not_found:
                raise

    # ---- commands and files ----

    async def exec(
        self, cmd: Sequence[str], *, stdin: Optional[str] = None, cwd: Optional[str] = None, timeout_sec: Optional[int] = None
    ) -> ExecResult:
        """Run a command (an argv list, no shell): ``{"stdout", "stderr", "exitCode", "durationMs"}``.

        ``timeout_sec`` is 30 by default and at most 600. Up to 90 s the command takes one call. A longer Linux
        command runs as a background job in the capsule that the client waits for in calls of at most a minute
        (one call through api.capsulate.dev ends after about 2 minutes), and answers the same way. Past its timeout
        the answer has ``timedOut`` and ``exitCode`` -1; for a background job also the output so far and
        ``outputDir``, where the command goes on writing. A Windows program (PowerShell, a .exe) always takes one
        call, so keep it under 2 minutes."""
        if isinstance(cmd, str):
            raise TypeError("exec takes an argv list; use run() for a shell snippet")
        argv = list(cmd)
        if X.runs_in_background(argv, timeout_sec):
            assert timeout_sec is not None
            return await self._exec_background(argv, stdin, cwd, timeout_sec)
        return await self._exec_once(argv, stdin, cwd, timeout_sec)

    async def _exec_once(self, argv: List[str], stdin: Optional[str], cwd: Optional[str], timeout_sec: Optional[int]) -> ExecResult:
        body = drop_none({"sessionId": self._sid, "cmd": argv, "stdin": stdin, "cwd": cwd, "timeoutSec": timeout_sec})
        try:
            res: ExecResult = await self._post("/exec", body, min_timeout=X.exec_wait_sec(timeout_sec))
            return res
        except CapsulateError as e:
            if X.gateway_gave_up(e):
                raise X.gateway_error(e) from e
            raise

    async def _exec_call(self, argv: List[str], timeout_sec: int, stdin: Optional[str] = None, cwd: Optional[str] = None) -> Any:
        body = drop_none({"sessionId": self._sid, "cmd": argv, "stdin": stdin, "cwd": cwd, "timeoutSec": timeout_sec})
        return await self._post("/exec", body, min_timeout=timeout_sec + X.EXEC_ANSWER_MARGIN_SEC)

    async def _exec_background(self, argv: List[str], stdin: Optional[str], cwd: Optional[str], timeout_sec: int) -> ExecResult:
        """BUG-131: start the command as a job in the capsule, wait for it in calls of at most a minute, read its
        output, remove its folder. A capsule that cannot start a job (no /bin/sh or setsid) runs it in one call."""
        clock = self._c._clock
        job = X.new_job_dir()
        t0 = clock()
        deadline = t0 + timeout_sec
        try:
            start = X.read_answer(await self._exec_call(X.start_argv(job, argv, bool(stdin)), 30, stdin=stdin or None, cwd=cwd))
        except CapsulateError as e:
            # The API could not run the starter (502): a capsule without /bin/sh, such as Windows, or a node that
            # failed. Ask whether the job's folder exists before running the command any other way, so it never
            # runs twice.
            if e.status != 502:
                raise
            try:
                probe = X.read_answer(await self._exec_call(X.probe_argv(job), 15))
            except CapsulateError as p:
                if p.status != 502:
                    raise e from p
                probe = X.Answer("other", "", "")
            if probe.state == "absent":
                raise
            start = probe
        if start.state != "started":
            return await self._exec_once(argv, stdin, cwd, timeout_sec)

        while True:
            left = deadline - clock()
            final = left <= X.POLL_WAIT_MAX_SEC
            wait_sec = max(1, int(-(-min(left, X.POLL_WAIT_MAX_SEC) // 1)))
            a = await self._exec_poll(job, wait_sec, final, deadline)
            duration_ms = int((clock() - t0) * 1000)
            if a.state in ("done", "lost"):
                try:
                    await self._exec_call(["rm", "-rf", job], 15)
                except CapsulateError:
                    pass
                if a.state == "done":
                    assert a.code is not None
                    return {"stdout": a.stdout, "stderr": a.stderr, "exitCode": a.code, "durationMs": duration_ms}
                return {"stdout": a.stdout, "stderr": X.killed_stderr(a.stderr), "exitCode": -1, "durationMs": duration_ms}
            if a.state == "running":
                if final:
                    return {
                        "stdout": a.stdout,
                        "stderr": a.stderr,
                        "exitCode": -1,
                        "timedOut": True,
                        "durationMs": duration_ms,
                        "outputDir": job,
                    }
                continue
            raise X.folder_gone(job, self._p("/exec"))

    async def _exec_poll(self, job: str, wait_sec: int, final: bool, deadline: float) -> X.Answer:
        """One wait in the capsule, asked again on a network error, a gateway or the edge's no-route 404 (BUG-135):
        the command runs on meanwhile, and a wait is safe to repeat."""
        attempt = 1
        while True:
            try:
                return X.read_answer(await self._exec_call(X.poll_argv(job, wait_sec, final), wait_sec + 15))
            except CapsulateError as e:
                if not X.transient(e) or attempt >= X.POLL_ATTEMPTS or self._c._clock() > deadline + 120:
                    raise X.lost_contact(e, job) from e
                await self._c._sleep(X.retry_pause_sec(attempt))
                attempt += 1

    async def run(self, code: str, *, lang: str = "bash", cwd: Optional[str] = None, timeout_sec: Optional[int] = None) -> ExecResult:
        """Run a snippet: ``bash`` (default), ``sh``, ``python``, ``node`` or ``powershell`` (Windows: it runs in the
        desktop session's PowerShell, about 0.3 s)."""
        return await self.exec(X.runner_argv(code, lang), cwd=cwd, timeout_sec=timeout_sec)

    async def read_file(self, path: str, *, max_bytes: Optional[int] = None) -> FileReadResult:
        """``{"path", "contentB64", "size", "truncated"}``."""
        res: FileReadResult = await self._get("/files", drop_none({"path": path, "maxBytes": max_bytes}))
        return res

    async def read_bytes(self, path: str) -> bytes:
        res = await self.read_file(path)
        return unb64(res.get("contentB64"))

    async def read_text(self, path: str, encoding: str = "utf-8") -> str:
        return (await self.read_bytes(path)).decode(encoding)

    async def write_file(
        self, path: str, content: Union[str, bytes], *, mode: Optional[str] = None, already_base64: bool = False
    ) -> FileWriteResult:
        """Write text or bytes to a path in the capsule (``mode`` like ``"0755"``; ``already_base64`` sends a base64
        string as it is)."""
        data = content if already_base64 and isinstance(content, str) else b64(content)
        res: FileWriteResult = await self._post("/files", drop_none({"sessionId": self._sid, "path": path, "contentB64": data, "mode": mode}))
        return res

    async def set_env(self, variables: Mapping[str, str], *, secret: bool = False) -> EnvSetResult:
        """Set environment variables for later commands; ``secret`` keeps their values out of logs."""
        res: EnvSetResult = await self._input("/env", {"vars": dict(variables), "secret": secret})
        return res

    # ---- seeing and acting on the screen (desktop capsules) ----

    async def screenshot(
        self,
        *,
        format: Optional[str] = None,
        quality: Optional[int] = None,
        scale: Optional[float] = None,
        x: Optional[int] = None,
        y: Optional[int] = None,
        w: Optional[int] = None,
        h: Optional[int] = None,
    ) -> ScreenshotResult:
        """``{"imageB64", "width", "height", ...}``; JPEG (``format="jpeg"``, ``quality``), scaled or a region when
        asked: fewer bytes travel faster."""
        res: ScreenshotResult = await self._input(
            "/screenshot", drop_none({"format": format, "quality": quality, "scale": scale, "x": x, "y": y, "w": w, "h": h})
        )
        return res

    async def screenshot_bytes(self, **opts: Any) -> bytes:
        """The screenshot's image bytes (PNG unless ``format="jpeg"``); the same options as ``screenshot``."""
        res = await self.screenshot(**opts)
        return unb64(res.get("imageB64"))

    async def click(
        self, x: int, y: int, *, button: str = "left", count: int = 1, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None
    ) -> InputResult:
        """Click at (x, y); ``count=2`` double-clicks. ``screenshot=True`` returns the screen after the click."""
        res: InputResult = await self._input("/click", {"x": x, "y": y, "button": button, "count": count, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def move(self, x: int, y: int, *, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None) -> InputResult:
        res: InputResult = await self._input("/move", {"x": x, "y": y, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def scroll(
        self, x: int, y: int, dx: int, dy: int, *, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None
    ) -> InputResult:
        res: InputResult = await self._input("/scroll", {"x": x, "y": y, "dx": dx, "dy": dy, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def drag(
        self,
        x1: int,
        y1: int,
        x2: int,
        y2: int,
        *,
        button: str = "left",
        screenshot: bool = False,
        screenshot_delay_ms: Optional[int] = None,
    ) -> InputResult:
        body = {"x1": x1, "y1": y1, "x2": x2, "y2": y2, "button": button, **shot(screenshot, screenshot_delay_ms)}
        res: InputResult = await self._input("/drag", body)
        return res

    async def stroke(
        self,
        points: Sequence[Sequence[float]],
        *,
        smooth: bool = False,
        closed: bool = False,
        step_ms: Optional[int] = None,
        button: str = "left",
        screenshot: bool = False,
        screenshot_delay_ms: Optional[int] = None,
    ) -> InputResult:
        """Drag along a path of [x, y] points: press at the first, move through every one, release at the last. A
        curve, a circle, a signature; ``smooth`` curves through the points, ``closed`` returns to the start."""
        body: Dict[str, Any] = {"path": [list(p) for p in points], "button": button}
        if smooth:
            body["smooth"] = True
        if closed:
            body["closed"] = True
        if step_ms:
            body["stepMs"] = step_ms
        res: InputResult = await self._input("/drag", {**body, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def pen(
        self,
        *,
        path: Optional[Sequence[Sequence[float]]] = None,
        samples: Optional[Sequence[Mapping[str, Any]]] = None,
        tool: Optional[str] = None,
        screenshot: bool = False,
        screenshot_delay_ms: Optional[int] = None,
        **profile: Any,
    ) -> PenResult:
        """A pen stroke with pressure, tilt, hover, the eraser and barrel buttons (FEAT-76). Give ``path=[[x, y], ...]``
        and a profile in the REST API's names (``pressure=[0.2, 0.9]``, ``taper={"in": 0.15}``, ``tiltX=30``,
        ``speed=500``, ``hover=True``, ``holdMs=800``...), or ``samples=[{"x": 1, "y": 2, "t": 0, "pressure": 0.4}, ...]``.
        The answer names what this capsule's pen dropped (``ignored``) or took coarser (``reduced``); a screen without
        a pen answers 409 ``pen_unavailable``. The phone of an Android capsule: ``capsule.phone.pen(...)``."""
        body = drop_none(
            {
                "tool": tool,
                "samples": [dict(s) for s in samples] if samples is not None else None,
                "path": [list(p) for p in path] if path is not None else None,
                **profile,
            }
        )
        res: PenResult = await self._input("/pen", {**body, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def type(self, text: str, *, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None) -> InputResult:
        """Type text (any script) into what has the focus."""
        res: InputResult = await self._input("/type", {"text": text, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def key(
        self, *keys: str, hold_ms: Optional[int] = None, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None
    ) -> InputResult:
        """Press keys in order; each is one key or a ``+`` chord (xdotool names): ``key("ctrl+l", "Return")``.
        ``hold_ms`` holds each one down that long before it is released (FEAT-90): ``key("w", hold_ms=500)``."""
        if not keys:
            raise ValueError("key needs at least one key")
        body = drop_none({"keys": list(keys), "holdMs": hold_ms or None})
        res: InputResult = await self._input("/key", {**body, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def touch(
        self,
        gesture: Optional[str] = None,
        *,
        x: Optional[float] = None,
        y: Optional[float] = None,
        contacts: Optional[Sequence[Mapping[str, Any]]] = None,
        screenshot: bool = False,
        screenshot_delay_ms: Optional[int] = None,
        **options: Any,
    ) -> TouchResult:
        """A touch on the capsule's touch screen, up to 10 fingers (FEAT-90). A gesture around ``x``, ``y``: ``tap``,
        ``double_tap``, ``long_press``, ``swipe`` (``dx``, ``dy``), ``pinch`` (``scale=2`` zooms in) or ``rotate``
        (``degrees=90``), with options in the REST API's names (``fingers``, ``spread``, ``durationMs``, ``holdMs``...);
        or ``contacts=[{"path": [[x, y], ...], "startMs": 0}, ...]``. A screen without touch answers 409
        ``touch_unavailable``."""
        body = drop_none(
            {
                "gesture": gesture,
                "x": x,
                "y": y,
                "contacts": [dict(c) for c in contacts] if contacts is not None else None,
                **options,
            }
        )
        res: TouchResult = await self._input("/touch", {**body, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def capture_audio(self, seconds: float, *, from_: Optional[str] = None, rate: Optional[int] = None) -> AudioCaptureResult:
        """Record what the capsule's speaker plays (FEAT-88): the next ``seconds`` (0.1 to 30), or with ``from_="last"``
        the seconds just before the call. The answer has ``audio`` (a mono 16-bit WAV, base64), ``peakDb``, ``rmsDb``
        and ``silent``; ``wav_bytes`` adds the decoded file. ``rate`` is 8000, 16000 (default), 24000, 44100 or
        48000. A capsule without sound answers 409 ``sound_unavailable``."""
        res: AudioCaptureResult = await self._input("/audio/capture", drop_none({"seconds": seconds, "from": from_, "rate": rate}))
        if isinstance(res, dict) and isinstance(res.get("audio"), str):
            res["wav_bytes"] = unb64(res["audio"])
        return res

    async def play_to_mic(self, audio: Union[bytes, bytearray, str], *, wait: bool = True) -> AudioPlayResult:
        """Play a sound file into the capsule's microphone (FEAT-88): WAV, MP3, Ogg, Opus, FLAC or anything ffmpeg
        reads, at most 1.5 MB and 60 seconds, as bytes or base64. ``wait=False`` answers once it starts."""
        body: Dict[str, Any] = {"audio": audio if isinstance(audio, str) else b64(bytes(audio))}
        if not wait:
            body["wait"] = False
        res: AudioPlayResult = await self._input("/audio/play_to_mic", body)
        return res

    # ---- reading the screen: the accessibility tree, OCR, windows ----

    async def ui_tree(self, *, max_depth: Optional[int] = None, window: Optional[str] = None, interesting: Optional[bool] = None, scope: Optional[str] = None) -> UITreeResult:
        """The accessibility tree (AT-SPI on Linux, UIAutomation on Windows). scope "screen" (the default for an
        interesting tree) lists what is on the screen now, "all" every element; offscreen counts what was left out."""
        res: UITreeResult = await self._input("/ui_tree", drop_none({"maxDepth": max_depth, "window": window, "interesting": interesting, "scope": scope}))
        return res

    async def find_element(self, selector: Selector, *, limit: Optional[int] = None, window: Optional[str] = None) -> FindElementResult:
        """Elements matching a selector such as ``{"role": "push button", "name": "Save"}``, best first."""
        res: FindElementResult = await self._input("/find_element", drop_none({"selector": dict(selector), "limit": limit, "window": window}))
        return res

    async def wait_element(self, selector: Selector, *, timeout_ms: Optional[int] = None, window: Optional[str] = None) -> WaitElementResult:
        """Wait in the capsule until an element matching the selector appears, or ``timeout_ms`` passes."""
        res: WaitElementResult = await self._input(
            "/wait_element", drop_none({"selector": dict(selector), "timeoutMs": timeout_ms, "window": window})
        )
        return res

    async def ocr(self, *, x: Optional[int] = None, y: Optional[int] = None, w: Optional[int] = None, h: Optional[int] = None) -> OCRResult:
        """Read the text on the screen (or a region) that is not in the accessibility tree."""
        res: OCRResult = await self._input("/ocr", drop_none({"x": x, "y": y, "w": w, "h": h}))
        return res

    async def pixel(self, x: int, y: int) -> PixelResult:
        """A pixel's colour (``{"color": "#0b1f5b", "r", "g", "b"}``)."""
        res: PixelResult = await self._post("/pixel", {"x": x, "y": y})
        return res

    async def menus(self, window: Optional[str] = None) -> MenusResult:
        """Every menu of the focused window (or the one whose title contains ``window``) with its items, read by
        opening each menu and closing it again: the quick way to learn an application's commands. A few seconds."""
        res: MenusResult = await self._post("/menus", {"window": window} if window else {})
        return res

    async def clipboard(self) -> ClipboardResult:
        """The desktop clipboard's text."""
        res: ClipboardResult = await self._input("/clipboard", {})
        return res

    async def set_clipboard(self, text: str) -> InputResult:
        res: InputResult = await self._input("/clipboard/set", {"text": text})
        return res

    async def windows(self) -> WindowListResult:
        """The top-level windows."""
        res: WindowListResult = await self._input("/windows", {})
        return res

    async def focus_window(self, *, id: Optional[str] = None, title: Optional[str] = None) -> InputResult:
        """Raise a window by id or by a part of its title."""
        if not id and not title:
            raise ValueError("focus_window needs an id or a title")
        res: InputResult = await self._input("/windows/focus", drop_none({"id": id, "title": title}))
        return res

    async def screen_info(self) -> ScreenInfoResult:
        """The screen's size, the pointer, the active window, and what its pen, touch and sound can do."""
        res: ScreenInfoResult = await self._input("/screen", {})
        return res

    async def set_screen_size(self, size: ScreenSizeArg) -> ScreenSizeResult:
        """Change a desktop's screen size live: ``"1920x1080"``, ``(1920, 1080)`` or ``{"width", "height"}``
        (FEAT-111). Kept across restarts and snapshots. A Windows desktop takes ``WINDOWS_DESKTOP_SCREEN_SIZES`` at
        100% scale; the phone of an Android capsule is ``capsule.phone.set_screen()``."""
        path = self._p("/screen/size")
        res: ScreenSizeResult = await self._post("/screen/size", {"surface": "desktop", **desktop_screen(size, path)})
        return res

    # ---- the complete toolset: elements and windows without coordinates ----

    async def element_action(
        self,
        action: str,
        selector: Selector,
        *,
        value: Optional[str] = None,
        window: Optional[str] = None,
        index: Optional[int] = None,
    ) -> ElementActionResult:
        """Act on the element a selector finds, without coordinates: ``set_value`` (``value``), ``clear``, ``toggle``,
        ``expand``, ``collapse``, ``invoke``, ``select`` (``value`` names the option), ``focus``,
        ``scroll_into_view``. ``index`` picks among several matches. Raises CapsulateError 422 (code
        ``not_found`` or ``unsupported``) when it could not happen."""
        body = drop_none({"selector": dict(selector), "value": value, "window": window, "index": index})
        res: ElementActionResult = await self._input(f"/element/{enc(action)}", body)
        return res

    async def set_value(self, selector: Selector, value: str, *, window: Optional[str] = None, index: Optional[int] = None) -> ElementActionResult:
        """Replace a field's text (or a slider's value) by element."""
        return await self.element_action("set_value", selector, value=value, window=window, index=index)

    async def window_action(
        self,
        action: str,
        *,
        id: Optional[str] = None,
        title: Optional[str] = None,
        x: Optional[int] = None,
        y: Optional[int] = None,
        w: Optional[int] = None,
        h: Optional[int] = None,
    ) -> WindowActionResult:
        """``minimize``, ``maximize``, ``restore``, ``close``, ``move`` (``x``, ``y``), ``resize`` (``w``, ``h``) or
        ``focus`` a window, by id or a part of its title."""
        if not id and not title:
            raise ValueError("window_action needs an id or a title")
        body = drop_none({"id": id, "title": title, "x": x, "y": y, "w": w, "h": h})
        res: WindowActionResult = await self._input(f"/windows/{enc(action)}", body)
        return res

    async def open(self, target: str, *, kind: Optional[str] = None, wait_ms: Optional[int] = None) -> OpenResult:
        """Open a URL (the default browser), a file (its default app) or an app by name (``kind`` ``"url"``,
        ``"file"`` or ``"app"``, guessed when left out); ``wait_ms`` waits for its window and returns it."""
        res: OpenResult = await self._input("/open", drop_none({"target": target, "kind": kind, "waitMs": wait_ms}))
        return res

    async def wait_for(
        self,
        condition: str,
        *,
        selector: Optional[Selector] = None,
        window: Optional[str] = None,
        text: Optional[str] = None,
        timeout_ms: Optional[int] = None,
        stable_ms: Optional[int] = None,
    ) -> WaitForResult:
        """Wait in the capsule until ``present``, ``absent``, ``enabled``, ``text`` (``text`` in the element's name or
        value), ``window`` (a title) or ``screen_stable`` (nothing changes for ``stable_ms``) holds. ``timeout_ms``
        10000 by default, at most 120000."""
        body = drop_none(
            {
                "condition": condition,
                "selector": dict(selector) if selector else None,
                "window": window,
                "text": text,
                "timeoutMs": timeout_ms,
                "stableMs": stable_ms,
            }
        )
        res: WaitForResult = await self._input("/wait_for", body)
        return res

    async def run_actions(
        self,
        steps: Sequence[RunStep],
        *,
        observe: Optional[str] = None,
        skill: Optional[str] = None,
        frames: Optional[Mapping[str, Any]] = None,
    ) -> RunActionsResult:
        """Several steps in one call: they run back to back on the server and the run stops at the first that fails.

        Each step is ``{"do": "<verb>", ...the verb's own fields}``: the computer-use verbs by endpoint
        (``click``, ``type``, ``key``, ``find_element``, ...), ``element`` and ``window`` actions, ``open``,
        ``wait_for``, ``browser_<verb>``, ``exec``, ``write_file``, ``read_file``, ``click_element``, ``say``,
        ``pause``, and the skill verbs ``use``, ``check``, ``pixel`` and ``menus``. ``expect`` makes a step wait for
        what should follow it, ``save`` keeps fields of its result as ``{{name}}`` for later steps, ``optional``
        lets it fail. ``observe`` returns a look at the end (``screenshot``, ``ui_tree``, ``browser_snapshot``).
        At most 200 steps and 90 s in all; for longer work start a run (``cap.runs.start``)."""
        body: Dict[str, Any] = {"steps": [dict(s) for s in steps]}
        if observe:
            body["observe"] = observe
        if skill:
            body["skill"] = skill
        if frames:
            body["frames"] = dict(frames)
        res: RunActionsResult = await self._post("/actions", body)
        return res

    @property
    def browser(self) -> AsyncBrowser:
        """The agent's own Chrome in this desktop capsule, driven at page speed while a person can watch."""
        return AsyncBrowser(self._c, self._sid)

    @property
    def phone(self) -> AsyncPhone:
        """The phone of an Android capsule: taps, typing, keys, swipes, its element tree, in the phone's pixels."""
        return AsyncPhone(self._c, self._sid)

    # ---- find, act, verify: reliable steps on top of the verbs ----

    async def locate(self, selector: Selector, *, wait_ms: int = 0, window: Optional[str] = None) -> UIElement:
        """The one element a selector names, waiting up to ``wait_ms`` for it. Raises CapsulateError 404 when there is
        none, or when the capsule has no accessibility backend (fall back to pixels then)."""
        if wait_ms > 0:
            w = await self.wait_element(selector, timeout_ms=wait_ms, window=window)
            el = w.get("element")
            if w.get("found") and el:
                return el
            raise _not_found(f"element not found within {wait_ms} ms: {_show(selector)}", self._p("/wait_element"))
        r = await self.find_element(selector, limit=1, window=window)
        if r.get("backend") == "none":
            raise _not_found("UI introspection unavailable on this capsule (no accessibility backend)", self._p("/find_element"))
        matches = r.get("matches") or []
        if not matches:
            raise _not_found(f"element not found: {_show(selector)}", self._p("/find_element"))
        return matches[0]

    async def find_and_click(
        self,
        selector: Selector,
        *,
        button: str = "left",
        count: int = 1,
        wait_ms: int = 0,
        window: Optional[str] = None,
    ) -> UIElement:
        """Find an element (waiting up to ``wait_ms``), click its centre, and return it."""
        el = await self.locate(selector, wait_ms=wait_ms, window=window)
        await self.click(int(el["cx"]), int(el["cy"]), button=button, count=count)
        return el

    async def click_text(self, text: str, *, wait_ms: int = 0, window: Optional[str] = None) -> UIElement:
        """Click the element whose name or value is ``text``."""
        return await self.find_and_click({"text": text}, wait_ms=wait_ms, window=window)

    async def fill_by_name(self, name: str, value: str, *, wait_ms: int = 0, window: Optional[str] = None, clear: bool = True) -> UIElement:
        """Click into the text field named ``name`` and type ``value`` (a triple click selects what is there first,
        unless ``clear=False``)."""
        el = await self.locate({"name": name, "role": "text"}, wait_ms=wait_ms, window=window)
        await self.click(int(el["cx"]), int(el["cy"]), count=3 if clear else 1)
        await self.type(value)
        return el

    async def verify(self, selector: Selector, *, window: Optional[str] = None) -> bool:
        """True when an element matching the selector is there now."""
        r = await self.find_element(selector, limit=1, window=window)
        return int(r.get("count") or 0) > 0

    # ---- live computer use: who drives the shared screen, handoff, asking, narration, console links ----

    async def control(self) -> ControlStatus:
        """Who is driving the shared screen: ``free``, ``agent`` (the AI) or ``human``."""
        res: ControlStatus = await self._get("/control")
        return res

    async def take_control(self, *, as_: Optional[str] = None, note: Optional[str] = None) -> ControlStatus:
        """Take the screen: as the AI by default with an API key, ``as_="person"`` to hold it for a person. The AI is
        refused (409 ``human_in_control``) while a person holds it."""
        res: ControlStatus = await self._post("/control/take", drop_none({"as": as_, "note": note}))
        return res

    async def release_control(self, *, as_: Optional[str] = None, note: Optional[str] = None) -> ControlStatus:
        """Let go of the screen. The AI can never release a person's hold."""
        res: ControlStatus = await self._post("/control/release", drop_none({"as": as_, "note": note}))
        return res

    async def set_pace(self, pace: str) -> ControlStatus:
        """How the AI's input plays on the screen: ``fast``, ``natural`` or ``presentation`` while a person watches."""
        res: ControlStatus = await self._post("/control/pace", {"pace": pace})
        return res

    async def set_visible(self, visible: bool) -> ControlStatus:
        """Visible mode: on, do every step on the screen (the person wants to watch); off, commands first."""
        res: ControlStatus = await self._post("/control/visible", {"visible": visible})
        return res

    async def set_care(self, care: str) -> ControlStatus:
        """How carefully the AI checks its work: ``quick``, ``balanced`` (the default) or ``careful``."""
        res: ControlStatus = await self._post("/control/care", {"care": care})
        return res

    async def wait_control(self, *, version: Optional[int] = None, timeout_sec: Optional[int] = None) -> ControlWaitResult:
        """One long poll (at most 25 s): answers when the control version moves past ``version``, or at the timeout."""
        q = drop_none({"version": version, "timeout": timeout_sec})
        res: ControlWaitResult = await self._c._send(Request("GET", self._p("/control/wait"), query=q, min_timeout=(timeout_sec or 25) + 15))
        return res

    async def wait_for_handback(self, *, timeout: float = 600.0) -> HandbackResult:
        """Wait until a person hands the screen back (at once when nobody holds it), up to ``timeout`` seconds."""
        deadline = self._c._clock() + timeout
        st = await self.control()
        while st.get("state") == "human":
            left = deadline - self._c._clock()
            if left <= 0:
                return {"handedBack": False, "control": st}
            r = await self.wait_control(version=st.get("version"), timeout_sec=max(1, min(25, int(-(-left // 1)))))
            st = r.get("control") or st
        out: HandbackResult = {"handedBack": True, "control": st}
        if st.get("note"):
            out["note"] = st["note"]
        return out

    async def handoff(
        self,
        note: str,
        *,
        wait: bool = True,
        timeout: float = 600.0,
        notify: Optional[bool] = None,
        on_handoff: Optional[Callable[[HandoffResult], Any]] = None,
    ) -> HandbackResult:
        """Hand the screen to a person with a note ("Please sign in, then hand it back") and, by default, wait up to
        ``timeout`` seconds until they hand it back; their note comes back in ``note``. The capsule's owner is mailed
        the note and a one-tap link to the screen (``notify=False`` skips it); ``on_handoff`` gets the link first,
        to show it to your person."""
        body: Dict[str, Any] = {"note": note}
        if notify is not None:
            body["notify"] = notify
        h: HandoffResult = await self._post("/control/handoff", body)
        if on_handoff:
            on_handoff(h)
        extra: Dict[str, Any] = {"emailed": bool(h.get("emailed"))}
        if h.get("link"):
            extra["link"] = h["link"]
            if h.get("linkExpiresAt"):
                extra["linkExpiresAt"] = h["linkExpiresAt"]
        if not wait:
            res: HandbackResult = {"handedBack": False, "control": h}
        else:
            res = await self.wait_for_handback(timeout=timeout)
        res.update(extra)  # type: ignore[typeddict-item]
        return res

    async def ask(
        self,
        question: str,
        options: Sequence[str],
        *,
        wait: bool = True,
        timeout: float = 600.0,
        ttl_sec: Optional[int] = None,
        notify: Optional[bool] = None,
        on_ask: Optional[Callable[[AskStatus], Any]] = None,
    ) -> AskStatus:
        """Ask the capsule's person a question with two to six fixed answers (FEAT-91) and, by default, wait up to
        ``timeout`` seconds for the tap (it may come back still ``open``). The owner is mailed a one-tap answer link
        that works on a phone; ``on_ask`` gets it first. The question stays open ``ttl_sec`` (an hour by default).
        Any capsule, with or without a screen."""
        body = drop_none({"question": question, "options": list(options), "ttlSec": ttl_sec, "notify": notify})
        a: AskStatus = await self._post("/ask", body)
        if on_ask:
            on_ask(a)
        if not wait:
            return a
        res = await self.wait_for_answer(a["askId"], timeout=timeout)
        if a.get("link"):
            res["link"] = a["link"]
        if "emailed" in a:
            res["emailed"] = a["emailed"]
        return res

    async def get_ask(self, ask_id: str) -> AskStatus:
        res: AskStatus = await self._get(f"/ask/{enc(ask_id)}")
        return res

    async def wait_for_answer(self, ask_id: str, *, timeout: float = 600.0) -> AskStatus:
        """Wait until the ask is answered, cancelled or expired, up to ``timeout`` seconds; it may come back open."""
        deadline = self._c._clock() + timeout
        st = await self.get_ask(ask_id)
        while st.get("status") == "open":
            left = deadline - self._c._clock()
            if left <= 0:
                return st
            wait = max(1, min(25, int(-(-left // 1))))
            r = await self._c._send(Request("GET", self._p(f"/ask/{enc(ask_id)}/wait"), query={"timeout": wait}, min_timeout=wait + 15))
            st = r.get("ask") or st
        return st

    async def answer_ask(self, ask_id: str, answer: str) -> AskStatus:
        """Answer an ask as the owner (one of its options)."""
        res: AskStatus = await self._post(f"/ask/{enc(ask_id)}/answer", {"answer": answer})
        return res

    async def cancel_ask(self, ask_id: str) -> AskStatus:
        """Close an open ask without an answer."""
        res: AskStatus = await self._post(f"/ask/{enc(ask_id)}/cancel", {})
        return res

    async def say(self, text: str) -> None:
        """Show one line of narration on every live console of the capsule."""
        await self._post("/say", {"text": text})

    async def console_link(self, *, mode: str = "view", ttl_sec: Optional[int] = None) -> ConsoleLink:
        """A signed, expiring link to watch (``view``) or drive (``control``) the screen in a browser, no login."""
        res: ConsoleLink = await self._post("/console-link", drop_none({"mode": mode, "ttlSec": ttl_sec}))
        return res

    async def revoke_console_links(self) -> None:
        """End every console link of the capsule and close the consoles opened with them."""
        await self._post("/console-links/revoke", {})

    # ---- proof of work: the trace, the result, the receipt, undo ----

    async def trace(self) -> TraceResult:
        """Every interaction this run, in order."""
        res: TraceResult = await self._get("/trace")
        return res

    async def result(self) -> RunResult:
        """The run's result: each step with its check, the verdict, the screen recording and the skill runs. Live while
        the capsule runs and kept after it ends as long as its recordings; a person opens it at ``resultUrl``."""
        res: RunResult = await self._get("/result")
        return res

    async def changes(self) -> RunChanges:
        """What the run changed on the computer since it began: files, settings and packages (FEAT-85). Needs a launch
        with ``receipt=True`` (the default for Linux desktop runs where the server takes receipts)."""
        res: RunChanges = await self._get("/changes")
        return res

    async def undo(self, *, idempotency_key: Optional[str] = None, create_timeout: float = DEFAULT_CREATE_TIMEOUT) -> AsyncCapsule:
        """Undo the run: a fresh capsule from the same starting point (the template, or the snapshot it was restored
        from) and the same settings replaces this one, which is destroyed in the background with its recording and
        receipt kept. Returns the fresh capsule's handle (new id, new credentials): use it from here on. It cannot take
        back what the run did outside the computer. Not for persistent computers or capsules with volumes: take a
        checkpoint and ``rollback()`` instead."""
        r = await self._c._post_until_created(self._p("/undo"), {}, idempotency_key, create_timeout, "undo")
        data = dict(r.get("capsule") or {})
        data["sessionId"] = r.get("sessionId") or data.get("sessionId")
        if r.get("resultUrl"):
            data["resultUrl"] = r["resultUrl"]
        return AsyncCapsule(self._c, data)

    async def report(self, *, artifacts: Sequence[str] = ()) -> RunReport:
        """Proof of a run: the action trace, the capsule's recordings, and the files named in ``artifacts`` pulled out
        of the capsule (each with its error when it could not be read)."""
        try:
            events = list((await self.trace()).get("events") or [])
        except CapsulateError:
            events = []
        try:
            recs = await self.recordings()
        except CapsulateError:
            recs = []
        files: List[RunArtifact] = []
        for path in artifacts:
            try:
                f = await self.read_file(path)
                files.append({"path": path, "contentB64": f.get("contentB64") or "", "bytes": int(f.get("size") or 0), "truncated": bool(f.get("truncated"))})
            except CapsulateError as e:
                files.append({"path": path, "error": str(e)})
        return {"sessionId": self._sid, "trace": events, "recordings": recs, "artifacts": files}

    # ---- checkpoints and snapshots ----

    async def snapshot(self, name: Optional[str] = None) -> Snapshot:
        """Save the capsule's disk as it is now; launch it again with ``capsules.create(snapshot=<id>)``. Billed by the
        stored bytes (``bytes``)."""
        res: Snapshot = await self._post("/snapshot", {"name": name} if name else {})
        return res

    async def snapshots(self) -> List[Snapshot]:
        res = await self._get("/snapshots")
        return list((res or {}).get("snapshots") or [])

    async def delete_snapshot(self, snapshot_id: str) -> Any:
        return await self._c._send(Request("DELETE", self._p(f"/snapshots/{enc(snapshot_id)}")))

    async def checkpoint(self, name: Optional[str] = None) -> Snapshot:
        """A checkpoint before something risky: a snapshot of the disk now. ``rollback(checkpoint["id"])`` returns to
        it."""
        return await self.snapshot(name)

    async def checkpoints(self) -> List[Snapshot]:
        """This capsule's checkpoints (its snapshots)."""
        return await self.snapshots()

    async def rollback(
        self,
        checkpoint_id: str,
        *,
        size: Optional[str] = None,
        destroy_current: bool = True,
        idempotency_key: Optional[str] = None,
        create_timeout: float = DEFAULT_CREATE_TIMEOUT,
    ) -> AsyncCapsule:
        """Roll back to a checkpoint: launch a fresh capsule cloned from it and return its handle (a new id and
        address: use it from here on). By default this capsule is destroyed. At the team's capsule limit (every Free
        team runs one) the restore is let one over and the API destroys this capsule once the new one is up, even with
        ``destroy_current=False``. A restore boots a clone (minutes on Windows), so it asks again like a launch."""
        body = drop_none(
            {
                "snapshotId": checkpoint_id,
                "templateId": self.data.get("templateId"),
                "size": size or self.data.get("size"),
                "teamId": self.data.get("teamId"),
            }
        )
        data = await self._c._post_until_created("/sessions", body, idempotency_key, create_timeout, "rollback")
        restored = AsyncCapsule(self._c, data)
        if destroy_current:
            try:
                await self.destroy()
            except CapsulateError:
                pass  # best effort: the restored capsule is what matters
        return restored

    # ---- volumes, sharing, ports ----

    async def volumes(self) -> List[Volume]:
        """The volumes attached to this capsule."""
        res = await self._get("/volumes")
        return list((res or {}).get("volumes") or [])

    async def attach_volume(self, volume_id: str, *, mount_path: Optional[str] = None, read_only: bool = False) -> VolumeAttachResult:
        res: VolumeAttachResult = await self._post(f"/volumes/{enc(volume_id)}/attach", drop_none({"mountPath": mount_path, "readOnly": read_only}))
        return res

    async def detach_volume(self, volume_id: str) -> Volume:
        res: Volume = await self._post(f"/volumes/{enc(volume_id)}/detach")
        return res

    async def share(self, guests: Sequence[Mapping[str, str]]) -> List[GuestInviteResult]:
        """Share the capsule: ``[{"email": "a@example.com", "permission": "read-only" | "interactive"}]``; each guest
        gets a link."""
        res: List[GuestInviteResult] = await self._post("/share", {"guests": [dict(g) for g in guests]})
        return res

    async def guests(self) -> List[GuestData]:
        """The capsule's active guests (change or remove one with ``cap.sharing``)."""
        res: Optional[List[GuestData]] = await self._get("/guests")
        return res or []

    async def spectate(self) -> Any:
        """Start co-watching (a read-only live view)."""
        return await self._post("/spectate")

    async def forward_port(self, port: int, *, name: Optional[str] = None) -> PortForward:
        """Reach a port inside the capsule from outside; the answer names the public port."""
        res: PortForward = await self._post("/ports", drop_none({"privatePort": port, "name": name}))
        return res

    async def remove_port(self, public_port: int) -> Any:
        return await self._c._send(Request("DELETE", self._p(f"/ports/{int(public_port)}")))

    # ---- recordings ----

    async def recordings(self) -> List[Recording]:
        """The capsule's recordings (also after it is destroyed)."""
        res = await self._get("/recordings")
        return list((res or {}).get("recordings") or [])

    async def start_recording(self, *, fps: Optional[int] = None) -> RecordingStatus:
        """Start recording the screen, at ``fps`` frames a second (1 to 30; else the launch's ``record_fps``, else 8)."""
        res: RecordingStatus = await self._post("/recordings/start", {"fps": fps} if fps is not None else None)
        return res

    async def stop_recording(self) -> Union[Recording, Dict[str, Any]]:
        """Stop the recording; the saved recording, or ``{"recording": False, "captured": False}``."""
        res: Union[Recording, Dict[str, Any]] = await self._post("/recordings/stop")
        return res

    async def recording_status(self) -> RecordingStatus:
        res: RecordingStatus = await self._get("/recordings/status")
        return res

    async def download_recording(self, recording_id: str) -> bytes:
        """A recording's video (MP4) bytes."""
        res: bytes = await self._c._send(Request("GET", self._p(f"/recordings/{enc(recording_id)}"), raw=True, min_timeout=600))
        return res

    # ---- the lesson recording on this capsule ----

    async def lesson(self) -> Optional[Lesson]:
        """The lesson recording (or paused) on this capsule, or None."""
        return await self._c.lessons.on_capsule(self._sid)


def _show(selector: Selector) -> str:
    return json.dumps(dict(selector), sort_keys=True)


def _not_found(message: str, path: str) -> CapsulateError:
    return CapsulateError(message, status=404, body={"error": "not_found", "message": message}, request=("POST", path))


__all__: Tuple[str, ...] = ("AsyncCapsule",)
