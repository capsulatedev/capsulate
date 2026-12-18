"""The asyncio client, ``AsyncCapsulate``, and its capsules resource.

This file is the source of ``capsulate/_sync/client.py`` (``Capsulate``): ``tools/unasync.py`` writes it.
"""

from __future__ import annotations

import time
from typing import Any, Dict, List, Mapping, Optional, Sequence, Union

import httpx

from .._http import (
    DEFAULT_CREATE_TIMEOUT,
    Config,
    LaunchLoop,
    Request,
    enc,
    network_error,
    new_idempotency_key,
    parse,
    prepare,
)
from .._util import ScreenSizeArg, desktop_screen, egress_body
from ..errors import CapsulateError
from ..models import Capsule as CapsuleData
from ..models import Limits, Snapshot
from ._io import HttpClient, Lock, sleep
from .capsule import AsyncCapsule
from .resources import (
    AsyncApiKeys,
    AsyncBilling,
    AsyncBundles,
    AsyncCatalog,
    AsyncDemos,
    AsyncSharing,
    AsyncTeamRecordings,
    AsyncTeams,
    AsyncTemplates,
    AsyncVolumes,
    AsyncWebhooks,
)
from .skills import AsyncInbox, AsyncLessons, AsyncRuns, AsyncSkills


class AsyncCapsulate:
    """The asyncio client. Credentials: ``api_key`` or ``CAPSULATE_API_KEY`` (or a ``token``).

    ::

        async with AsyncCapsulate() as cap:
            async with await cap.capsules.launch("ubuntu", size="1c2g") as box:
                print((await box.run("echo hi"))["stdout"])
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        token: Optional[str] = None,
        base_url: Optional[str] = None,
        team_id: Optional[str] = None,
        timeout: Optional[float] = None,
        headers: Optional[Mapping[str, str]] = None,
        user_agent: Optional[str] = None,
        allow_insecure_base_url: Optional[bool] = None,
        http_client: Optional[HttpClient] = None,
    ) -> None:
        self._cfg = Config.build(api_key, token, base_url, team_id, timeout, headers, user_agent, allow_insecure_base_url)
        self._http = http_client or HttpClient(timeout=self._cfg.timeout)
        self._own_http = http_client is None
        #: How the client pauses and tells time; tests replace them.
        self._sleep = sleep
        self._clock = time.monotonic
        self._cached_team: Optional[str] = None
        self._team_lock: Optional[Lock] = None
        self.capsules = AsyncCapsules(self)
        #: The teams these credentials belong to, and their members.
        self.teams = AsyncTeams(self)
        #: Balance, prices and where a template can launch.
        self.billing = AsyncBilling(self)
        self.api_keys = AsyncApiKeys(self)
        #: What you can launch: operating systems, software bundles, your saved templates.
        self.catalog = AsyncCatalog(self)
        self.bundles = AsyncBundles(self)
        self.templates = AsyncTemplates(self)
        #: Disks that outlive a capsule.
        self.volumes = AsyncVolumes(self)
        #: Guests of a shared capsule.
        self.sharing = AsyncSharing(self)
        #: Every recording of the team, and its recording policy.
        self.recordings = AsyncTeamRecordings(self)
        #: Public demo links that launch a capsule for any visitor.
        self.demos = AsyncDemos(self)
        #: Where the team's events go, signed and retried.
        self.webhooks = AsyncWebhooks(self)
        #: The team's skill library: learn once, repeat in minutes.
        self.skills = AsyncSkills(self)
        #: A skill's procedure, or a list of steps, in the background; it waits for you where run_actions would stop.
        self.runs = AsyncRuns(self)
        #: What waits for someone in the team.
        self.inbox = AsyncInbox(self)
        #: Teaching sessions a skill is learned from.
        self.lessons = AsyncLessons(self)

    async def _send(self, req: Request) -> Any:
        kwargs = prepare(self._cfg, req)
        try:
            res = await self._http.request(**kwargs)
        except httpx.HTTPError as e:
            raise network_error(self._cfg, req, e) from e
        return parse(req, res)

    # ---- the team a call is for ----

    async def team_id(self, explicit: Optional[str] = None) -> str:
        """The team a team-scoped call uses: the argument, the configured one, else the first of yours (asked once)."""
        if explicit:
            return explicit
        if self._cfg.team_id:
            return self._cfg.team_id
        if self._team_lock is None:
            self._team_lock = Lock()
        async with self._team_lock:
            if self._cached_team:
                return self._cached_team
            teams = await self._send(Request("GET", "/teams"))
            if not teams:
                raise CapsulateError(
                    "No team found for these credentials, and no team_id was given. Pass team_id.",
                    status=400,
                    request=("GET", "/teams"),
                )
            self._cached_team = str(teams[0]["id"])
            return self._cached_team

    async def _team_or_none(self, explicit: Optional[str] = None) -> Optional[str]:
        """The team, or None when it cannot be looked up (the API then uses the key's own team)."""
        try:
            return await self.team_id(explicit)
        except CapsulateError:
            return None

    async def _launch_team(self, explicit: Optional[str]) -> Optional[str]:
        """The team a launch names (FEAT-34): with an API key and none given, none at all, and the API launches into the
        key's own team without a GET /teams first. A token still looks it up."""
        if explicit or self._cfg.team_id or self._cached_team:
            return explicit or self._cfg.team_id or self._cached_team
        if self._cfg.api_key:
            return None
        return await self.team_id()

    async def _post_until_created(
        self, path: str, body: Mapping[str, Any], idempotency_key: Optional[str], create_timeout: float, call: str
    ) -> Any:
        """POST a request that launches a capsule (a launch, a rollback, an undo) with an Idempotency-Key, asking again
        while the API is still creating it (202) or when a gateway drops the request, until the answer, a refusal or
        the time limit. ``call`` names the SDK call to repeat in the timeout's error."""
        loop = LaunchLoop(
            key=idempotency_key or new_idempotency_key(), limit=create_timeout, clock=self._clock, call=call, path=path
        )
        req = Request("POST", path, body=dict(body), headers={"Idempotency-Key": loop.key})
        while True:
            try:
                data = await self._send(req)
            except CapsulateError as e:
                await self._sleep(loop.on_error(e))
                continue
            wait = loop.on_answer(data)
            if wait is None:
                return data
            await self._sleep(wait)

    async def limits(self, team_id: Optional[str] = None) -> Limits:
        """What the team's plan allows: capsule types, lifetime, persistent computers."""
        tid = await self._team_or_none(team_id)
        res: Limits = await self._send(Request("GET", "/limits", query={"teamId": tid} if tid else None))
        return res

    # ---- the client's life ----

    async def aclose(self) -> None:
        if self._own_http:
            await self._http.aclose()

    async def __aenter__(self) -> AsyncCapsulate:
        return self

    async def __aexit__(self, *exc: Any) -> None:
        await self.aclose()

    def __repr__(self) -> str:
        return f"{type(self).__name__}({self._cfg!r})"


def _launch_body(
    team_id: Optional[str],
    template: Optional[str],
    *,
    size: Optional[str],
    region: Optional[str],
    bundle: Optional[str],
    snapshot: Optional[str],
    skill: Optional[str],
    skill_version: Optional[int],
    volumes: Optional[Sequence[str]],
    env: Optional[Mapping[str, str]],
    on_start: Optional[str],
    on_destroy: Optional[str],
    record: Optional[bool],
    record_fps: Optional[int],
    receipt: Optional[bool],
    timezone: Optional[str],
    locale: Optional[str],
    keyboard: Optional[str],
    screen: Optional[ScreenSizeArg],
    egress: Optional[Union[Sequence[str], Mapping[str, Any]]],
    persistent: bool,
    idle_minutes: Optional[int],
    ephemeral_public_key: Optional[str],
    wait_for: Optional[str],
) -> Dict[str, Any]:
    if idle_minutes is not None and not persistent:
        # The API ignores idleMinutes on a capsule that is not persistent, so asking for one without the other is a
        # mistake to say out loud, before anything is launched (FEAT-14).
        raise CapsulateError("idle_minutes applies only to a persistent computer: pass persistent=True as well", status=0, request=("POST", "/sessions"))
    if not template and not snapshot and not skill:
        raise CapsulateError("a launch needs a template, a snapshot or a skill", status=0, request=("POST", "/sessions"))
    if wait_for not in (None, "exec", "ssh"):
        raise CapsulateError('wait_for is "exec" or "ssh"', status=0, request=("POST", "/sessions"))
    body: Dict[str, Any] = {"teamId": team_id} if team_id else {}
    for key, value in (
        ("templateId", template),
        ("size", size),
        ("skill", skill),
        ("skillVersion", skill_version),
        ("region", region),
        ("bundleId", bundle),
        ("snapshotId", snapshot),
        ("onStart", on_start),
        ("onDestroy", on_destroy),
        ("recordFps", record_fps),
        ("timezone", timezone),
        ("locale", locale),
        ("keyboard", keyboard),
        ("ephemeralPublicKey", ephemeral_public_key),
    ):
        if value:
            body[key] = value
    if volumes:
        body["volumeIds"] = list(volumes)
    if env:
        body["env"] = dict(env)
    # False is the off switch for the server's recording and receipt defaults, so it is sent too; None follows them.
    if record is not None:
        body["record"] = bool(record)
    if receipt is not None:
        body["receipt"] = bool(receipt)
    if screen is not None:
        body["screen"] = desktop_screen(screen, "/sessions")
    if egress is not None:  # an empty list is a policy too: no network at all
        body["egress"] = egress_body(egress)
    if persistent:
        body["persistent"] = True
    if idle_minutes is not None:
        body["idleMinutes"] = idle_minutes
    if wait_for:
        body["waitFor"] = wait_for
    return body


class AsyncCapsules:
    """Launch, list and find capsules. Everything you do in one is on its handle (``AsyncCapsule``); ``attach(id)``
    gives the handle of a capsule you know the id of without asking the API."""

    def __init__(self, client: AsyncCapsulate) -> None:
        self._c = client

    async def create(
        self,
        template: Optional[str] = None,
        *,
        size: Optional[str] = None,
        region: Optional[str] = None,
        bundle: Optional[str] = None,
        snapshot: Optional[str] = None,
        skill: Optional[str] = None,
        skill_version: Optional[int] = None,
        volumes: Optional[Sequence[str]] = None,
        env: Optional[Mapping[str, str]] = None,
        on_start: Optional[str] = None,
        on_destroy: Optional[str] = None,
        record: Optional[bool] = None,
        record_fps: Optional[int] = None,
        receipt: Optional[bool] = None,
        timezone: Optional[str] = None,
        locale: Optional[str] = None,
        keyboard: Optional[str] = None,
        screen: Optional[ScreenSizeArg] = None,
        egress: Optional[Union[Sequence[str], Mapping[str, Any]]] = None,
        persistent: bool = False,
        idle_minutes: Optional[int] = None,
        ephemeral_public_key: Optional[str] = None,
        wait_for: Optional[str] = None,
        team_id: Optional[str] = None,
        idempotency_key: Optional[str] = None,
        create_timeout: float = DEFAULT_CREATE_TIMEOUT,
    ) -> AsyncCapsule:
        """Launch a capsule and return its handle.

        ``template`` is a template id or alias (``"ubuntu"``, ``"ubuntu-desktop"``, ...), ``size`` like ``"2c4g"``.
        ``skill`` launches from a skill's saved environment. ``snapshot`` restores a snapshot or saved template.
        ``record`` (Linux desktops) records the screen onto the run's result page; None follows the server's
        default and False turns it off; ``record_fps`` is 1 to 30. ``receipt`` takes a receipt of what the run
        changes (``capsule.changes()``). ``timezone`` (IANA), ``locale`` (``"fa_IR"``) and ``keyboard`` (XKB
        layout) set the computer's language. ``screen`` is a Linux desktop's size (``"1920x1080"``). ``egress`` is
        a network allowlist of host names and CIDRs (``[]`` means no network). ``persistent=True`` keeps the
        computer and puts it to sleep after ``idle_minutes`` without use.

        A plain headless launch answers as soon as commands and files work, while its SSH login finishes in the
        background (``capsule.ready`` says how far it is); ``wait_for="ssh"`` answers only once SSH works. The
        launch carries an Idempotency-Key and asks again while the API is still creating the capsule (202) or when
        a gateway drops the request, so one call always gets the one capsule it launched; ``create_timeout`` (s)
        bounds that."""
        body = _launch_body(
            await self._c._launch_team(team_id),
            template,
            size=size,
            region=region,
            bundle=bundle,
            snapshot=snapshot,
            skill=skill,
            skill_version=skill_version,
            volumes=volumes,
            env=env,
            on_start=on_start,
            on_destroy=on_destroy,
            record=record,
            record_fps=record_fps,
            receipt=receipt,
            timezone=timezone,
            locale=locale,
            keyboard=keyboard,
            screen=screen,
            egress=egress,
            persistent=persistent,
            idle_minutes=idle_minutes,
            ephemeral_public_key=ephemeral_public_key,
            wait_for=wait_for,
        )
        data = await self._c._post_until_created("/sessions", body, idempotency_key, create_timeout, "create")
        return AsyncCapsule(self._c, data)

    async def launch(self, template: Optional[str] = None, *, wait_timeout: float = 120.0, **opts: Any) -> AsyncCapsule:
        """``create`` (same arguments), then wait until the capsule is ACTIVE."""
        box = await self.create(template, **opts)
        return box if box.status == "ACTIVE" else await box.wait_until_active(timeout=wait_timeout)

    async def get(self, session_id: str) -> AsyncCapsule:
        """The capsule, read from the API."""
        return AsyncCapsule(self._c, await self._c._send(Request("GET", f"/sessions/{enc(session_id)}")))

    def attach(self, session_id: str) -> AsyncCapsule:
        """A handle on a capsule you know the id of, without asking the API first."""
        return AsyncCapsule(self._c, {"sessionId": session_id})

    async def list(self, team_id: Optional[str] = None) -> List[CapsuleData]:
        """The team's active capsules."""
        tid = await self._c.team_id(team_id)
        res: Optional[List[CapsuleData]] = await self._c._send(Request("GET", f"/teams/{enc(tid)}/sessions/active"))
        return res or []  # the API answers null when the team has none

    async def history(self, team_id: Optional[str] = None) -> List[CapsuleData]:
        """The team's capsules, destroyed ones included."""
        tid = await self._c.team_id(team_id)
        res: Optional[List[CapsuleData]] = await self._c._send(Request("GET", f"/teams/{enc(tid)}/sessions/history"))
        return res or []

    async def destroy(self, session_id: str) -> Any:
        return await self.attach(session_id).destroy()

    async def suspend(self, session_id: str) -> Any:
        return await self.attach(session_id).suspend()

    async def resume(self, session_id: str) -> Any:
        return await self.attach(session_id).resume()

    async def checkpoint(self, session_id: str, name: Optional[str] = None) -> Snapshot:
        """A checkpoint (snapshot) of the capsule's disk as it is now."""
        return await self.attach(session_id).checkpoint(name)

    async def rollback(
        self,
        session_id: str,
        checkpoint_id: str,
        *,
        size: Optional[str] = None,
        destroy_current: bool = True,
        idempotency_key: Optional[str] = None,
        create_timeout: float = DEFAULT_CREATE_TIMEOUT,
    ) -> AsyncCapsule:
        """Roll a capsule back to a checkpoint: a fresh capsule cloned from it (same template, size and team) replaces
        it. Returns the new handle (a new id); see ``AsyncCapsule.rollback``."""
        current = await self.get(session_id)
        return await current.rollback(
            checkpoint_id, size=size, destroy_current=destroy_current, idempotency_key=idempotency_key, create_timeout=create_timeout
        )

    async def undo(
        self, session_id: str, *, idempotency_key: Optional[str] = None, create_timeout: float = DEFAULT_CREATE_TIMEOUT
    ) -> AsyncCapsule:
        """Undo a run: a fresh capsule from the same starting point replaces this one (see ``AsyncCapsule.undo``)."""
        return await self.attach(session_id).undo(idempotency_key=idempotency_key, create_timeout=create_timeout)


__all__ = ["AsyncCapsulate", "AsyncCapsules"]
