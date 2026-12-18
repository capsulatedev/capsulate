"""A fake API for the tests: records every request and answers from a handler."""

import json
from typing import Any, Callable, List, Tuple

import httpx

from capsulate import AsyncCapsulate, Capsulate

KEY = "cap_live_test_key"
BASE = "https://api.example.test"
P = "/api/v1/sessions/s-1"

ACTIVE = {
    "sessionId": "s-1",
    "status": "ACTIVE",
    "templateId": "ubuntu-22.04-headless",
    "size": "2c4g",
    "teamId": "team-1",
    "connectionHost": "ssh.example.test",
    "connectionPortSsh": 22001,
    "ephemeralUsername": "user-abcdefgh",
}


class Api:
    def __init__(self, handler: Callable[..., Any]) -> None:
        self.handler = handler
        self.calls: List[Tuple[str, str, dict, Any, httpx.Headers]] = []
        self.timeouts: List[Any] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        try:
            body = json.loads(request.content) if request.content else None
        except ValueError:
            body = request.content
        self.calls.append((request.method, request.url.path, dict(request.url.params), body, request.headers))
        self.timeouts.append(request.extensions.get("timeout"))
        out = self.handler(request.method, request.url.path, body, request)
        if isinstance(out, httpx.Response):
            return out
        status, payload = out
        return httpx.Response(status, json=payload)

    def routes(self) -> List[Tuple[str, str]]:
        return [(c[0], c[1]) for c in self.calls]


def client(api: Api, **kw: Any) -> Capsulate:
    kw.setdefault("team_id", "team-1")
    cap = Capsulate(KEY, base_url=BASE, http_client=httpx.Client(transport=httpx.MockTransport(api)), **kw)
    cap._sleep = lambda s: None  # type: ignore[method-assign]
    return cap


def aclient(api: Api, **kw: Any) -> AsyncCapsulate:
    kw.setdefault("team_id", "team-1")
    cap = AsyncCapsulate(KEY, base_url=BASE, http_client=httpx.AsyncClient(transport=httpx.MockTransport(api)), **kw)

    async def no_sleep(s: float) -> None:
        return None

    cap._sleep = no_sleep  # type: ignore[method-assign]
    return cap


class Clock:
    """A clock the test moves: each read returns ``now``, then adds ``step``."""

    def __init__(self, step: float = 0.0) -> None:
        self.now = 1000.0
        self.step = step

    def __call__(self) -> float:
        t = self.now
        self.now += self.step
        return t
