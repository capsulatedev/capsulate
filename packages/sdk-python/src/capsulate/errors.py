"""Errors of the Capsulate SDK."""

from __future__ import annotations

from typing import Any, Optional, Tuple


class CapsulateError(Exception):
    """A failed call. ``status`` is the HTTP status (0 for a network failure); ``body`` the parsed answer.

    ``retry_after_sec`` is the server's Retry-After in seconds when it gave one (a 503 for something that is still
    starting, such as the phone of an Android capsule right after a take)."""

    def __init__(
        self,
        message: str,
        *,
        status: int,
        body: Any = None,
        request: Tuple[str, str] = ("", ""),
        retry_after_sec: Optional[float] = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.body = body
        self.request = request
        self.retry_after_sec = retry_after_sec

    @property
    def code(self) -> Optional[str]:
        """The machine code of the error body, when it has one (``human_in_control``, ``not_found``, ...)."""
        if isinstance(self.body, dict) and isinstance(self.body.get("error"), str):
            return str(self.body["error"])
        return None

    @property
    def suggestion(self) -> Optional[str]:
        """The next step the API named with a refusal, when it named one (also part of the message)."""
        if isinstance(self.body, dict) and isinstance(self.body.get("suggestion"), str):
            return str(self.body["suggestion"])
        return None

    @property
    def is_auth_error(self) -> bool:
        return self.status in (401, 403)

    @property
    def is_not_found(self) -> bool:
        return self.status == 404

    @property
    def is_payment_required(self) -> bool:
        return self.status == 402

    @property
    def is_human_in_control(self) -> bool:
        """A person holds the capsule's shared screen, so an AI input was refused (409). Wait with
        ``wait_for_handback()`` and try again."""
        return self.status == 409 and self.code == "human_in_control"


class CapsulateAuthError(CapsulateError):
    """The SDK was used without credentials."""

    def __init__(self, message: str = "No Capsulate credentials provided. Pass api_key or set CAPSULATE_API_KEY.") -> None:
        super().__init__(message, status=401)


class WebhookVerificationError(Exception):
    """A webhook delivery that does not verify: no or wrong signature, a timestamp too far from now, or no JSON."""


__all__ = ["CapsulateAuthError", "CapsulateError", "WebhookVerificationError"]
