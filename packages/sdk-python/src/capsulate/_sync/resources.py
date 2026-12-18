# Written by tools/unasync.py from capsulate/_async/resources.py. Do not edit.
"""Team resources: teams, billing, API keys, the catalog, volumes, sharing, recordings, demo links, webhooks.

Written by ``tools/unasync.py`` from ``capsulate/_async/resources.py``: edit that file, not this one.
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
    from .client import Capsulate


class _Resource:
    def __init__(self, client: Capsulate) -> None:
        self._c = client

    def _get(self, path: str, query: Optional[Mapping[str, Any]] = None) -> Any:
        return self._c._send(Request("GET", path, query=query))

    def _post(self, path: str, body: Any = None, query: Optional[Mapping[str, Any]] = None) -> Any:
        return self._c._send(Request("POST", path, body=body, query=query))

    def _delete(self, path: str, query: Optional[Mapping[str, Any]] = None) -> Any:
        return self._c._send(Request("DELETE", path, query=query))


class Teams(_Resource):
    def list(self) -> List[TeamSummary]:
        """The teams these credentials belong to."""
        res: Optional[List[TeamSummary]] = self._get("/teams")
        return res or []

    def members(self, team_id: Optional[str] = None) -> List[TeamMember]:
        res: Optional[List[TeamMember]] = self._get(f"/teams/{enc(self._c.team_id(team_id))}/members")
        return res or []

    def balance(self, team_id: Optional[str] = None) -> BillingBalance:
        """The team's credit balance (the same as ``cap.billing.balance()``)."""
        return self._c.billing.balance(team_id)


class Billing(_Resource):
    def balance(self, team_id: Optional[str] = None) -> BillingBalance:
        """The team's credit balance."""
        res: BillingBalance = self._get(f"/teams/{enc(self._c.team_id(team_id))}/billing/balance")
        return res

    def pricing(self) -> PricingResponse:
        """The price list: per size and per meter."""
        res: PricingResponse = self._get("/pricing")
        return res

    def availability(self, template_id: str) -> AvailabilityResponse:
        """Where a template can launch now: its sizes and regions with free capacity."""
        res: AvailabilityResponse = self._get("/availability", {"templateId": template_id})
        return res


class ApiKeys(_Resource):
    def list(self, team_id: Optional[str] = None) -> List[ApiKey]:
        res: Optional[List[ApiKey]] = self._get(f"/teams/{enc(self._c.team_id(team_id))}/api-keys")
        return res or []

    def create(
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
        res: CreatedApiKey = self._post(f"/teams/{enc(self._c.team_id(team_id))}/api-keys", body)
        return res

    def revoke(self, key_id: str, team_id: Optional[str] = None) -> None:
        self._delete(f"/teams/{enc(self._c.team_id(team_id))}/api-keys/{enc(key_id)}")


class Catalog(_Resource):
    def list(self) -> List[CatalogArtifact]:
        """The operating systems and base templates you can launch."""
        res: Optional[List[CatalogArtifact]] = self._get("/catalog")
        return res or []


class Bundles(_Resource):
    def list(self) -> List[Bundle]:
        """Ready-made software bundles on top of a template, with live availability."""
        res: Optional[List[Bundle]] = self._get("/bundles")
        return res or []


class Templates(_Resource):
    def list(self, team_id: Optional[str] = None) -> List[Template]:
        """The team's saved templates; launch one with ``capsules.create(snapshot=<id>)``."""
        res: Optional[List[Template]] = self._get(f"/teams/{enc(self._c.team_id(team_id))}/templates")
        return res or []

    def delete(self, template: Union[str, Mapping[str, Any]], *, team_id: Optional[str] = None) -> None:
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
            found = next((t for t in self.list(team_id) if t.get("id") == template_id), None)
            session_id = found.get("sessionId") if found else None
            if not session_id:
                msg = f"no saved template {template_id} in the team"
                raise CapsulateError(msg, status=404, body={"error": "not_found", "message": msg}, request=("GET", "/templates"))
        self._delete(f"/sessions/{enc(str(session_id))}/snapshots/{enc(template_id)}")


class Volumes(_Resource):
    """Disks that outlive a capsule and attach to the next one. Billed per GB-month."""

    def create(self, name: str, size_gb: int, *, region: Optional[str] = None, team_id: Optional[str] = None) -> Volume:
        tid = self._c.team_id(team_id)
        res: Volume = self._post("/volumes", drop_none({"teamId": tid, "name": name, "sizeGb": size_gb, "region": region}))
        return res

    def list(self, team_id: Optional[str] = None) -> List[Volume]:
        res = self._get("/volumes", {"teamId": self._c.team_id(team_id)})
        return list((res or {}).get("volumes") or [])

    def get(self, volume_id: str) -> Volume:
        res: Volume = self._get(f"/volumes/{enc(volume_id)}")
        return res

    def delete(self, volume_id: str) -> None:
        self._delete(f"/volumes/{enc(volume_id)}")

    def attach(self, session_id: str, volume_id: str, *, mount_path: Optional[str] = None, read_only: bool = False) -> Any:
        return self._c.capsules.attach(session_id).attach_volume(volume_id, mount_path=mount_path, read_only=read_only)

    def detach(self, session_id: str, volume_id: str) -> Volume:
        return self._c.capsules.attach(session_id).detach_volume(volume_id)


class Sharing(_Resource):
    """A shared capsule's guests (share one with ``capsule.share()``)."""

    def guests(self, session_id: str) -> List[Guest]:
        return self._c.capsules.attach(session_id).guests()

    def set_permission(self, guest_id: str, permission: str) -> Guest:
        """``read-only`` or ``interactive``."""
        res: Guest = self._c._send(Request("PATCH", f"/guests/{enc(guest_id)}/permission", body={"permission": permission}))
        return res

    def remove(self, guest_id: str) -> None:
        self._delete(f"/guests/{enc(guest_id)}")


class TeamRecordings(_Resource):
    """Every recording of the team (capsules and demo visits), and whether desktop runs record by default."""

    def list(self, team_id: Optional[str] = None) -> List[TeamRecording]:
        res: Optional[List[TeamRecording]] = self._get("/recordings", {"teamId": self._c.team_id(team_id)})
        return res or []

    def delete(self, recording_id: str) -> None:
        """Delete a recording (its GB-month billing stops)."""
        self._delete(f"/recordings/{enc(recording_id)}")

    def policy(self, team_id: Optional[str] = None) -> RecordingPolicy:
        """Whether desktop runs record by default and how many days a run's recordings are kept; with a team, what
        applies to that team."""
        res: RecordingPolicy = self._get("/recordings/policy", {"teamId": team_id} if team_id else None)
        return res

    def team_switch(self, team_id: Optional[str] = None) -> Optional[bool]:
        """The team's own switch for recording its desktop runs: True, False, or None to follow the platform's."""
        r = self._get(f"/teams/{enc(self._c.team_id(team_id))}/recording")
        v = (r or {}).get("recordRuns")
        return v if isinstance(v, bool) else None

    def set_team_switch(self, record_runs: Optional[bool], team_id: Optional[str] = None) -> Optional[bool]:
        """Set the team's switch (owners and admins; an API key needs the admin scope). A launch's own ``record``
        still wins."""
        path = f"/teams/{enc(self._c.team_id(team_id))}/recording"
        r = self._c._send(Request("PUT", path, body={"recordRuns": record_runs}))
        v = (r or {}).get("recordRuns")
        return v if isinstance(v, bool) else None


class Demos(_Resource):
    """Public demo links: a shareable link that launches a live capsule for any visitor (no account), billed to you."""

    def create(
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
            "teamId": self._c.team_id(team_id),
            "name": name,
            **drop_none({"templateId": template_id, "snapshotId": snapshot_id, "startUrl": start_url, "region": region}),
            "size": size,
            "permission": permission,
            "ttlMinutes": ttl_minutes,
            "maxConcurrent": max_concurrent,
            "requireEmail": require_email,
            "record": record,
        }
        res: DemoLink = self._post("/demos", body)
        return res

    def list(self, team_id: Optional[str] = None) -> List[DemoLink]:
        res: Optional[List[DemoLink]] = self._get("/demos", {"teamId": self._c.team_id(team_id)})
        return res or []

    def get(self, demo_id: str) -> DemoLink:
        res: DemoLink = self._get(f"/demos/{enc(demo_id)}")
        return res

    def update(self, demo_id: str, **changes: Any) -> DemoLink:
        """Change a demo link's fields, in the API's names (``ttlMinutes=60``, ``maxConcurrent=2``, ...)."""
        res: DemoLink = self._c._send(Request("PATCH", f"/demos/{enc(demo_id)}", body=changes))
        return res

    def delete(self, demo_id: str) -> None:
        self._delete(f"/demos/{enc(demo_id)}")

    def sessions(self, demo_id: str) -> List[DemoSession]:
        """The demo's visits: who, when, how long, and the replay."""
        res: Optional[List[DemoSession]] = self._get(f"/demos/{enc(demo_id)}/sessions")
        return res or []

    @staticmethod
    def url(demo_id: str, app_origin: str = "https://app.capsulate.dev") -> str:
        """The public link of a demo."""
        return f"{app_origin.rstrip('/')}/demo/{demo_id}"


class Webhooks(_Resource):
    """Where the team's events go (FEAT-91). Each delivery is signed (Standard Webhooks) and retried for about 9 hours;
    check one with ``capsulate.verify_webhook``. Owners and admins manage them; an API key needs the admin scope."""

    def _base(self, team_id: Optional[str]) -> str:
        return f"/teams/{enc(self._c.team_id(team_id))}/webhooks"

    def list(self, team_id: Optional[str] = None) -> List[Webhook]:
        """The team's webhooks (never their secrets)."""
        res = self._get(self._base(team_id))
        return list((res or {}).get("webhooks") or [])

    def create(
        self, url: str, *, events: Optional[Sequence[str]] = None, description: Optional[str] = None, team_id: Optional[str] = None
    ) -> Webhook:
        """Add a webhook (at most 5 a team): an https URL on a public host, for ``events`` (all, new types included,
        when left out). The answer carries its signing ``secret``, shown only here and on a rotation."""
        body = drop_none({"url": url, "events": list(events) if events is not None else None, "description": description})
        res: Webhook = self._post(self._base(team_id), body)
        return res

    def delete(self, webhook_id: str, team_id: Optional[str] = None) -> None:
        """Remove a webhook and its delivery log."""
        self._delete(f"{self._base(team_id)}/{enc(webhook_id)}")

    def rotate_secret(self, webhook_id: str, team_id: Optional[str] = None) -> Webhook:
        """A new signing secret; the old one signs beside it for a day, so a receiver switches without a gap."""
        res: Webhook = self._post(f"{self._base(team_id)}/{enc(webhook_id)}/rotate", {})
        return res

    def test(self, webhook_id: str, team_id: Optional[str] = None) -> WebhookTestResult:
        """Send a ``webhook.test`` event now and say how it went."""
        res: WebhookTestResult = self._post(f"{self._base(team_id)}/{enc(webhook_id)}/test", {})
        return res

    def deliveries(self, webhook_id: str, team_id: Optional[str] = None) -> List[WebhookDelivery]:
        """The latest deliveries (up to 50, kept 7 days), newest first."""
        res = self._get(f"{self._base(team_id)}/{enc(webhook_id)}/deliveries")
        return list((res or {}).get("deliveries") or [])


__all__ = [
    "ApiKeys",
    "Billing",
    "Bundles",
    "Catalog",
    "Demos",
    "Sharing",
    "TeamRecordings",
    "Teams",
    "Templates",
    "Volumes",
    "Webhooks",
]
