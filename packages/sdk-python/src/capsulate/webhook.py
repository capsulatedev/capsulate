"""Check that a webhook delivery came from Capsulate (FEAT-91).

Deliveries are signed the Standard Webhooks way: header ``webhook-signature`` holds ``v1,`` + base64(HMAC-SHA256(secret,
``<webhook-id>.<webhook-timestamp>.<body>``)), and several signatures can come at once during a secret rotation.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import time
from typing import Any, Mapping, Optional, Sequence, Union

from .errors import WebhookVerificationError
from .models import WebhookEvent

Headers = Union[Mapping[str, str], Mapping[str, Sequence[str]], Any]


def _header(headers: Headers, name: str) -> str:
    get = getattr(headers, "get", None)
    if get is not None:
        v = get(name)
        if v is None:  # a plain dict with other casing
            for k in headers:
                if isinstance(k, str) and k.lower() == name:
                    v = headers[k]
                    break
        if isinstance(v, (list, tuple)):
            v = v[0] if v else None
        return str(v) if v is not None else ""
    return ""


def verify_webhook(
    secret: str,
    headers: Headers,
    body: Union[str, bytes, bytearray],
    *,
    tolerance_sec: int = 300,
    now: Optional[float] = None,
) -> WebhookEvent:
    """Verify a delivery with the webhook's secret (``whsec_...``) and return its event
    (``{"type", "timestamp", "data"}``). Pass the raw body exactly as received: a body parsed and serialized again will
    not verify. Headers may be any mapping (a dict, Flask's or Starlette's headers). Refuses a delivery stamped more than
    ``tolerance_sec`` from now, so a captured one cannot be replayed. Raises ``WebhookVerificationError`` otherwise."""
    msg_id = _header(headers, "webhook-id")
    ts = _header(headers, "webhook-timestamp")
    sigs = _header(headers, "webhook-signature")
    if not msg_id or not ts or not sigs:
        raise WebhookVerificationError("missing webhook-id, webhook-timestamp or webhook-signature")
    try:
        t = int(ts)
    except ValueError:
        raise WebhookVerificationError("webhook-timestamp is not a number") from None
    clock = time.time() if now is None else now
    if abs(int(clock) - t) > tolerance_sec:
        raise WebhookVerificationError("webhook-timestamp is outside the tolerance (a replay, or a wrong clock)")
    if not isinstance(secret, str):
        raise WebhookVerificationError("no webhook secret: pass the whsec_... secret of the webhook")
    raw_secret = secret[len("whsec_") :] if secret.startswith("whsec_") else secret
    try:
        key = base64.b64decode(raw_secret, validate=True)
    except (binascii.Error, ValueError):
        raise WebhookVerificationError("the secret is not a webhook secret (whsec_...)") from None
    if not key:
        # An empty key is one anyone can sign with: an unset secret must refuse every delivery.
        raise WebhookVerificationError("no webhook secret: pass the whsec_... secret of the webhook")
    raw = body.encode() if isinstance(body, str) else bytes(body)
    digest = hmac.new(key, msg_id.encode() + b"." + ts.encode() + b"." + raw, hashlib.sha256).digest()
    want = "v1," + base64.b64encode(digest).decode("ascii")
    if not any(hmac.compare_digest(sig.encode(), want.encode()) for sig in sigs.split(" ")):
        raise WebhookVerificationError("no signature matches")
    try:
        event: WebhookEvent = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise WebhookVerificationError("the body is not JSON") from None
    return event


__all__ = ["WebhookVerificationError", "verify_webhook"]
