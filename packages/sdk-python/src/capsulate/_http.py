"""The transport rules: auth, the base URL rule, JSON, errors, and the launch that asks again.

Each API call is described once as a ``Request``; the clients (``Capsulate`` and ``AsyncCapsulate``) send it with
httpx. Everything that is not I/O lives here so both clients behave the same.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Mapping, Optional
from urllib.parse import quote, urlsplit

import httpx

from . import __version__
from .errors import CapsulateAuthError, CapsulateError

DEFAULT_BASE_URL = "https://api.capsulate.dev"
DEFAULT_TIMEOUT = 120.0

_DOT_SEGMENT = re.compile(r"^(\.|%2e){1,2}$", re.IGNORECASE)
_CODE = re.compile(r"^[a-z0-9_]+$")


def enc(value: str) -> str:
    """Encode one path segment (every character but unreserved ones)."""
    return quote(str(value), safe="")


def is_loopback_host(host: str) -> bool:
    h = host.lower().strip("[]")
    if h == "localhost":
        return True
    try:
        return ipaddress.ip_address(h).is_loopback
    except ValueError:
        return False


def check_base_url(base_url: str, allow_insecure: bool = False) -> None:
    """Credentials go only to an https origin; plain http only to a loopback host or when allowed."""
    try:
        u = urlsplit(base_url)
    except ValueError as e:  # pragma: no cover - urlsplit rarely raises
        raise ValueError(f'Invalid Capsulate base URL "{base_url}"') from e
    if u.scheme == "https" and u.hostname:
        return
    if u.scheme == "http" and u.hostname:
        if allow_insecure or is_loopback_host(u.hostname):
            return
        raise ValueError(
            f"Refusing to send Capsulate credentials over plain http to {u.hostname}. Use https://, "
            "or set CAPSULATE_ALLOW_INSECURE_BASE_URL=1 if you really mean it."
        )
    raise ValueError(f'Invalid Capsulate base URL "{base_url}": expected an origin like https://api.capsulate.dev')


@dataclass
class Request:
    method: str
    path: str
    query: Optional[Mapping[str, Any]] = None
    body: Any = None
    headers: Dict[str, str] = field(default_factory=dict)
    #: Wait at least this many seconds for the answer, even when the client's ``timeout`` is shorter: for a call the
    #: server itself holds (an exec with a long ``timeout_sec``). Never shortens the client's.
    min_timeout: Optional[float] = None
    #: The answer is bytes (a zip, a video, a JPEG), not JSON.
    raw: bool = False


@dataclass
class Config:
    base_url: str
    api_key: Optional[str]
    token: Optional[str]
    timeout: float
    team_id: Optional[str]
    headers: Dict[str, str]
    user_agent: str

    @classmethod
    def build(
        cls,
        api_key: Optional[str],
        token: Optional[str],
        base_url: Optional[str],
        team_id: Optional[str],
        timeout: Optional[float],
        headers: Optional[Mapping[str, str]],
        user_agent: Optional[str],
        allow_insecure_base_url: Optional[bool],
    ) -> Config:
        api_key = api_key or os.environ.get("CAPSULATE_API_KEY")
        token = token or os.environ.get("CAPSULATE_TOKEN")
        if not api_key and not token:
            raise CapsulateAuthError()
        base = base_url or os.environ.get("CAPSULATE_BASE_URL") or DEFAULT_BASE_URL
        if allow_insecure_base_url is None:
            allow_insecure_base_url = os.environ.get("CAPSULATE_ALLOW_INSECURE_BASE_URL") == "1"
        check_base_url(base, allow_insecure_base_url)
        ua = f"capsulate-python/{__version__}"
        if user_agent:
            ua += f" {user_agent}"
        return cls(
            base_url=base.rstrip("/") + "/api/v1",
            api_key=api_key,
            token=token,
            timeout=timeout if timeout is not None else DEFAULT_TIMEOUT,
            team_id=team_id or os.environ.get("CAPSULATE_TEAM_ID"),
            headers=dict(headers or {}),
            user_agent=ua,
        )

    def auth_headers(self) -> Dict[str, str]:
        return {"Authorization": f"Bearer {self.api_key or self.token}"}

    def __repr__(self) -> str:  # never show a credential
        return f"Config(base_url={self.base_url!r}, team_id={self.team_id!r})"


def prepare(cfg: Config, req: Request) -> Dict[str, Any]:
    """The httpx arguments of a request, after the path rule."""
    pathname = re.split(r"[?#]", req.path, maxsplit=1)[0]
    # An id of "." or ".." would be resolved as a dot segment: deleting a snapshot named ".." would become
    # DELETE /sessions/{id}/, the route that destroys the capsule. Refuse such a path before anything is sent.
    if any(_DOT_SEGMENT.match(s) for s in pathname.split("/")):
        raise CapsulateError(f'Refusing {req.method} {req.path}: an id may not be "." or ".."', status=0, request=(req.method, req.path))
    headers = {"Accept": "application/json", "User-Agent": cfg.user_agent, **cfg.auth_headers(), **cfg.headers, **req.headers}
    if req.raw:
        headers["Accept"] = "*/*"
    kwargs: Dict[str, Any] = {"method": req.method, "url": cfg.base_url + req.path, "headers": headers}
    if req.min_timeout is not None and req.min_timeout > cfg.timeout:
        kwargs["timeout"] = req.min_timeout
    if req.query:
        kwargs["params"] = {k: _q(v) for k, v in req.query.items() if v is not None}
    if req.body is not None:
        kwargs["content"] = json.dumps(req.body).encode()
        headers["Content-Type"] = "application/json"
    return kwargs


def _q(v: Any) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    return str(v)


def parse(req: Request, res: httpx.Response) -> Any:
    """The JSON of a response (its bytes for a raw request), or a CapsulateError for a status that is not 2xx."""
    if req.raw and res.status_code < 400:
        return res.content
    parsed: Any = None
    if res.content:
        try:
            parsed = res.json()
        except ValueError:
            parsed = res.text
    if res.status_code >= 400:
        raise CapsulateError(
            _message(res.status_code, parsed),
            status=res.status_code,
            body=parsed,
            request=(req.method, req.path),
            retry_after_sec=_retry_after(res),
        )
    return parsed


_NUMBER = re.compile(r"^\s*\d+(\.\d+)?\s*$")


def _retry_after(res: httpx.Response) -> Optional[float]:
    """A response's Retry-After in seconds, when it gives one as a number (the API never sends the HTTP-date form)."""
    v = res.headers.get("retry-after")
    return float(v) if v is not None and _NUMBER.match(v) else None


def _message(status: int, body: Any) -> str:
    if isinstance(body, dict):
        code = body.get("error") if isinstance(body.get("error"), str) else ""
        msg = body.get("message") if isinstance(body.get("message"), str) else ""
        # A machine code with a human message ({"error":"browser_error","message":"no element named ..."}): the message
        # says what happened; the code stays on CapsulateError.code.
        said = msg if msg and (not code or _CODE.match(code)) else code
        if said:
            return _with_suggestion(said, body.get("suggestion"))
    if isinstance(body, str) and body.strip():
        return f"HTTP {status}: {body.strip()[:300]}"
    return f"HTTP {status}"


def _with_suggestion(said: str, suggestion: Any) -> str:
    """The next step a refusal names goes into the message, so an agent reading it sees what to do (BUG-121)."""
    nxt = suggestion.strip() if isinstance(suggestion, str) else ""
    if not nxt or nxt in said:
        return said
    return f"{said.strip().rstrip('.:;, ')}. {nxt}"


def network_error(cfg: Config, req: Request, err: Exception) -> CapsulateError:
    """A request that got no answer: the client stopped waiting (its timeout), or the network failed."""
    if isinstance(err, httpx.TimeoutException):
        wait = max(cfg.timeout, req.min_timeout or 0)
        return CapsulateError(
            f"No answer to {req.method} {req.path} within {round(wait)} s: the client stopped waiting (its timeout). "
            "The request may still be running on the server.",
            status=0,
            request=(req.method, req.path),
        )
    return CapsulateError(f"Network error calling {req.method} {req.path}: {err}", status=0, request=(req.method, req.path))


# ---- the launch that asks again (same rules as the TypeScript SDK 0.4.1): a launch, a rollback, an undo ----

MAX_DROPPED_LAUNCHES = 4
DEFAULT_CREATE_TIMEOUT = 15 * 60.0


def new_idempotency_key() -> str:
    return f"launch-{uuid.uuid4()}"


def is_launch_pending(data: Any) -> bool:
    return isinstance(data, dict) and data.get("status") == "CREATING" and not data.get("sessionId")


def is_dropped(err: Exception) -> bool:
    """The network or a gateway dropped the launch without the API's answer: with the key, asking again is safe."""
    if not isinstance(err, CapsulateError):
        return False
    s = err.status
    return s == 0 or s in (502, 504) or 520 <= s <= 524


@dataclass
class LaunchLoop:
    """The decisions of one launch; the clients do the sending and the sleeping."""

    key: str
    limit: float
    clock: Callable[[], float] = time.monotonic
    #: The SDK call a timeout error tells the caller to repeat, and the route it posts to.
    call: str = "create"
    path: str = "/sessions"
    deadline: float = 0.0
    creating: bool = False
    dropped: int = 0

    def __post_init__(self) -> None:
        self.deadline = self.clock() + self.limit

    def on_error(self, err: Exception) -> float:
        """Seconds to wait before asking again, or raise."""
        self.dropped += 1
        if not is_dropped(err) or self.clock() >= self.deadline or (not self.creating and self.dropped > MAX_DROPPED_LAUNCHES):
            raise err
        return min(2.0 * self.dropped, 10.0)

    def on_answer(self, data: Any) -> Optional[float]:
        """None when the capsule came; else seconds to wait before asking again (or raise at the deadline)."""
        self.dropped = 0
        if not is_launch_pending(data):
            return None
        self.creating = True
        if self.clock() >= self.deadline:
            raise CapsulateError(
                f"The capsule is still being created after {round(self.limit)} s. "
                f'Call {self.call} again with idempotency_key="{self.key}" to get it.',
                status=202,
                body=data,
                request=("POST", self.path),
            )
        return float(max(1, data.get("retryAfterSec") or 5))
