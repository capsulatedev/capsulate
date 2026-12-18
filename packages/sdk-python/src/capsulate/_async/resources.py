"""Team resources: teams, billing, API keys, the catalog, volumes, sharing, recordings, demo links, webhooks.

This file is the source of ``capsulate/_sync/resources.py``: ``tools/unasync.py`` writes it.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Dict, List, Mapping, Optional, Sequence, Union

from .._http import Request, enc
from .._util import drop_none
from ..errors import CapsulateError
from ..models import (
    ApiKey,
    AvailabilityResponse,
    BillingBalance,
    Bundle,
    CatalogArtifact,
    CreatedApiKey,
    DemoLink,
    DemoSession,
    Guest,
    PricingResponse,
    RecordingPolicy,
    TeamMember,
    TeamRecording,
    TeamSummary,
    Template,
    Volume,
    Webhook,
    WebhookDelivery,
    WebhookTestResult,
)

if TYPE_CHECKING:  # pragma: no cover
    from .client import AsyncCapsulate


class _Resource:
    def __init__(self, client: AsyncCapsulate) -> None:
        self._c = client

    async def _get(self, path: str, query: Optional[Mapping[str, Any]] = None) -> Any:
        return await self._c._send(Request("GET", path, query=query))

    async def _post(self, path: str, body: Any = None, query: Optional[Mapping[str, Any]] = None) -> Any:
        return await self._c._send(Request("POST", path, body=body, query=query))

    async def _delete(self, path: str, query: Optional[Mapping[str, Any]] = None) -> Any:
        return await self._c._send(Request("DELETE", path, query=query))


class AsyncTeams(_Resource):
    async def list(self) -> List[TeamSummary]:
        """The teams these credentials belong to."""
        res: Optional[List[TeamSummary]] = await self._get("/teams")
        return res or []

    async def members(self, team_id: Optional[str] = None) -> List[TeamMember]:
        res: Optional[List[TeamMember]] = await self._get(f"/teams/{enc(await self._c.team_id(team_id))}/members")
        return res or []

    async def balance(self, team_id: Optional[str] = None) -> BillingBalance:
        """The team's credit balance (the same as ``cap.billing.balance()``)."""
        return await self._c.billing.balance(team_id)


class AsyncBilling(_Resource):
    async def balance(self, team_id: Optional[str] = None) -> BillingBalance:
        """The team's credit balance."""
        res: BillingBalance = await self._get(f"/teams/{enc(await self._c.team_id(team_id))}/billing/balance")
        return res

    async def pricing(self) -> PricingResponse:
        """The price list: per size and per meter."""
        res: PricingResponse = await self._get("/pricing")
        return res

    async def availability(self, template_id: str) -> AvailabilityResponse:
        """Where a template can launch now: its sizes and regions with free capacity."""
        res: AvailabilityResponse = await self._get("/availability", {"templateId": template_id})
        return res


class AsyncApiKeys(_Resource):
    async def list(self, team_id: Optional[str] = None) -> List[ApiKey]:
        res: Optional[List[ApiKey]] = await self._get(f"/teams/{enc(await self._c.team_id(team_id))}/api-keys")
        return res or []

    async def create(
        self,
        name: str,
        scopes: Sequence[str],
        *,
        spend_cap_credits: Optional[float] = None,
        spend_alert_threshold: Optional[float] = None,
        team_id: Optional[str] = None,
    ) -> CreatedApiKey:
        """A new API key. Its plaintext ``key`` is in this answer only."""
        body = drop_none(
            {"name": name, "scopes": list(scopes), "spendCapCredits": spend_cap_credits, "spendAlertThreshold": spend_alert_threshold}
        )
        res: CreatedApiKey = await self._post(f"/teams/{enc(await self._c.team_id(team_id))}/api-keys", body)
        return res

    async def revoke(self, key_id: str, team_id: Optional[str] = None) -> None:
        await self._delete(f"/teams/{enc(await self._c.team_id(team_id))}/api-keys/{enc(key_id)}")


class AsyncCatalog(_Resource):
    async def list(self) -> List[CatalogArtifact]:
        """The operating systems and base templates you can launch."""
        res: Optional[List[CatalogArtifact]] = await self._get("/catalog")
        return res or []


class AsyncBundles(_Resource):
    async def list(self) -> List[Bundle]:
        """Ready-made software bundles on top of a template, with live availability."""
        res: Optional[List[Bundle]] = await self._get("/bundles")
        return res or []


class AsyncTemplates(_Resource):
    async def list(self, team_id: Optional[str] = None) -> List[Template]:
        """The team's saved templates; launch one with ``capsules.create(snapshot=<id>)``."""
        res: Optional[List[Template]] = await self._get(f"/teams/{enc(await self._c.team_id(team_id))}/templates")
        return res or []

    async def delete(self, template: Union[str, Mapping[str, Any]], *, team_id: Optional[str] = None) -> None:
        """Delete a saved template or a checkpoint: the dict ``list()``, ``checkpoint()`` or ``snapshot()`` gave, or its
        id. A template is billed by its stored bytes until it is deleted; it can be deleted after the capsule it was
        saved from is gone, but not while a capsule restored from it still runs (the API answers 502 then)."""
        if isinstance(template, str):
            template_id, session_id = template, None
        else:
            template_id, session_id = str(template.get("id") or ""), template.get("sessionId")
        if not template_id:
            raise ValueError("templates.delete needs a template or its id")
        if not session_id:
            found = next((t for t in await self.list(team_id) if t.get("id") == template_id), None)
            session_id = found.get("sessionId") if found else None
            if not session_id:
                msg = f"no saved template {template_id} in the team"
                raise CapsulateError(msg, status=404, body={"error": "not_found", "message": msg}, request=("GET", "/templates"))
        await self._delete(f"/sessions/{enc(str(session_id))}/snapshots/{enc(template_id)}")


class AsyncVolumes(_Resource):
    """Disks that outlive a capsule and attach to the next one. Billed per GB-month."""

    async def create(self, name: str, size_gb: int, *, region: Optional[str] = None, team_id: Optional[str] = None) -> Volume:
        tid = await self._c.team_id(team_id)
        res: Volume = await self._post("/volumes", drop_none({"teamId": tid, "name": name, "sizeGb": size_gb, "region": region}))
        return res

    async def list(self, team_id: Optional[str] = None) -> List[Volume]:
        res = await self._get("/volumes", {"teamId": await self._c.team_id(team_id)})
        return list((res or {}).get("volumes") or [])

    async def get(self, volume_id: str) -> Volume:
        res: Volume = await self._get(f"/volumes/{enc(volume_id)}")
        return res

    async def delete(self, volume_id: str) -> None:
        await self._delete(f"/volumes/{enc(volume_id)}")

    async def attach(self, session_id: str, volume_id: str, *, mount_path: Optional[str] = None, read_only: bool = False) -> Any:
        return await self._c.capsules.attach(session_id).attach_volume(volume_id, mount_path=mount_path, read_only=read_only)

    async def detach(self, session_id: str, volume_id: str) -> Volume:
        return await self._c.capsules.attach(session_id).detach_volume(volume_id)


class AsyncSharing(_Resource):
    """A shared capsule's guests (share one with ``capsule.share()``)."""

    async def guests(self, session_id: str) -> List[Guest]:
        return await self._c.capsules.attach(session_id).guests()

    async def set_permission(self, guest_id: str, permission: str) -> Guest:
        """``read-only`` or ``interactive``."""
        res: Guest = await self._c._send(Request("PATCH", f"/guests/{enc(guest_id)}/permission", body={"permission": permission}))
        return res

    async def remove(self, guest_id: str) -> None:
        await self._delete(f"/guests/{enc(guest_id)}")


class AsyncTeamRecordings(_Resource):
    """Every recording of the team (capsules and demo visits), and whether desktop runs record by default."""

    async def list(self, team_id: Optional[str] = None) -> List[TeamRecording]:
        res: Optional[List[TeamRecording]] = await self._get("/recordings", {"teamId": await self._c.team_id(team_id)})
        return res or []

    async def delete(self, recording_id: str) -> None:
        """Delete a recording (its GB-month billing stops)."""
        await self._delete(f"/recordings/{enc(recording_id)}")

    async def policy(self, team_id: Optional[str] = None) -> RecordingPolicy:
        """Whether desktop runs record by default and how many days a run's recordings are kept; with a team, what
        applies to that team."""
        res: RecordingPolicy = await self._get("/recordings/policy", {"teamId": team_id} if team_id else None)
        return res

    async def team_switch(self, team_id: Optional[str] = None) -> Optional[bool]:
        """The team's own switch for recording its desktop runs: True, False, or None to follow the platform's."""
        r = await self._get(f"/teams/{enc(await self._c.team_id(team_id))}/recording")
        v = (r or {}).get("recordRuns")
        return v if isinstance(v, bool) else None

    async def set_team_switch(self, record_runs: Optional[bool], team_id: Optional[str] = None) -> Optional[bool]:
        """Set the team's switch (owners and admins; an API key needs the admin scope). A launch's own ``record``
        still wins."""
        path = f"/teams/{enc(await self._c.team_id(team_id))}/recording"
        r = await self._c._send(Request("PUT", path, body={"recordRuns": record_runs}))
        v = (r or {}).get("recordRuns")
        return v if isinstance(v, bool) else None


class AsyncDemos(_Resource):
    """Public demo links: a shareable link that launches a live capsule for any visitor (no account), billed to you."""

    async def create(
        self,
        name: str,
        *,
        template_id: Optional[str] = None,
        snapshot_id: Optional[str] = None,
        start_url: Optional[str] = None,
        size: str = "1c2g",
        region: Optional[str] = None,
        permission: str = "interactive",
        ttl_minutes: int = 30,
        max_concurrent: int = 0,
        require_email: bool = False,
        record: bool = False,
        team_id: Optional[str] = None,
    ) -> DemoLink:
        """A demo link from a template, or from one of your saved templates (``snapshot_id``: each visitor gets a copy
        with your app installed). ``start_url`` opens a page full screen on a desktop."""
        if not template_id and not snapshot_id:
            raise TypeError("demos.create needs a template_id or a snapshot_id")
        body: Dict[str, Any] = {
            "teamId": await self._c.team_id(team_id),
            "name": name,
            **drop_none({"templateId": template_id, "snapshotId": snapshot_id, "startUrl": start_url, "region": region}),
            "size": size,
            "permission": permission,
            "ttlMinutes": ttl_minutes,
            "maxConcurrent": max_concurrent,
            "requireEmail": require_email,
            "record": record,
        }
        res: DemoLink = await self._post("/demos", body)
        return res

    async def list(self, team_id: Optional[str] = None) -> List[DemoLink]:
        res: Optional[List[DemoLink]] = await self._get("/demos", {"teamId": await self._c.team_id(team_id)})
        return res or []

    async def get(self, demo_id: str) -> DemoLink:
        res: DemoLink = await self._get(f"/demos/{enc(demo_id)}")
        return res

    async def update(self, demo_id: str, **changes: Any) -> DemoLink:
        """Change a demo link's fields, in the API's names (``ttlMinutes=60``, ``maxConcurrent=2``, ...)."""
        res: DemoLink = await self._c._send(Request("PATCH", f"/demos/{enc(demo_id)}", body=changes))
        return res

    async def delete(self, demo_id: str) -> None:
        await self._delete(f"/demos/{enc(demo_id)}")

    async def sessions(self, demo_id: str) -> List[DemoSession]:
        """The demo's visits: who, when, how long, and the replay."""
        res: Optional[List[DemoSession]] = await self._get(f"/demos/{enc(demo_id)}/sessions")
        return res or []

    @staticmethod
    def url(demo_id: str, app_origin: str = "https://app.capsulate.dev") -> str:
        """The public link of a demo."""
        return f"{app_origin.rstrip('/')}/demo/{demo_id}"


class AsyncWebhooks(_Resource):
    """Where the team's events go (FEAT-91). Each delivery is signed (Standard Webhooks) and retried for about 9 hours;
    check one with ``capsulate.verify_webhook``. Owners and admins manage them; an API key needs the admin scope."""

    async def _base(self, team_id: Optional[str]) -> str:
        return f"/teams/{enc(await self._c.team_id(team_id))}/webhooks"

    async def list(self, team_id: Optional[str] = None) -> List[Webhook]:
        """The team's webhooks (never their secrets)."""
        res = await self._get(await self._base(team_id))
        return list((res or {}).get("webhooks") or [])

    async def create(
        self, url: str, *, events: Optional[Sequence[str]] = None, description: Optional[str] = None, team_id: Optional[str] = None
    ) -> Webhook:
        """Add a webhook (at most 5 a team): an https URL on a public host, for ``events`` (all, new types included,
        when left out). The answer carries its signing ``secret``, shown only here and on a rotation."""
        body = drop_none({"url": url, "events": list(events) if events is not None else None, "description": description})
        res: Webhook = await self._post(await self._base(team_id), body)
        return res

    async def delete(self, webhook_id: str, team_id: Optional[str] = None) -> None:
        """Remove a webhook and its delivery log."""
        await self._delete(f"{await self._base(team_id)}/{enc(webhook_id)}")

    async def rotate_secret(self, webhook_id: str, team_id: Optional[str] = None) -> Webhook:
        """A new signing secret; the old one signs beside it for a day, so a receiver switches without a gap."""
        res: Webhook = await self._post(f"{await self._base(team_id)}/{enc(webhook_id)}/rotate", {})
        return res

    async def test(self, webhook_id: str, team_id: Optional[str] = None) -> WebhookTestResult:
        """Send a ``webhook.test`` event now and say how it went."""
        res: WebhookTestResult = await self._post(f"{await self._base(team_id)}/{enc(webhook_id)}/test", {})
        return res

    async def deliveries(self, webhook_id: str, team_id: Optional[str] = None) -> List[WebhookDelivery]:
        """The latest deliveries (up to 50, kept 7 days), newest first."""
        res = await self._get(f"{await self._base(team_id)}/{enc(webhook_id)}/deliveries")
        return list((res or {}).get("deliveries") or [])


__all__ = [
    "AsyncApiKeys",
    "AsyncBilling",
    "AsyncBundles",
    "AsyncCatalog",
    "AsyncDemos",
    "AsyncSharing",
    "AsyncTeamRecordings",
    "AsyncTeams",
    "AsyncTemplates",
    "AsyncVolumes",
    "AsyncWebhooks",
]
