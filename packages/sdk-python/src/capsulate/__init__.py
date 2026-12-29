"""Capsulate: isolated cloud computers for AI agents and developers.

    from capsulate import Capsulate

    cap = Capsulate()  # CAPSULATE_API_KEY from the environment
    with cap.capsules.launch(template="ubuntu", size="2c4g") as box:
        print(box.run("uname -a")["stdout"])

``Capsulate`` blocks; ``AsyncCapsulate`` has the same methods for asyncio (``await`` each call). The answers are
plain dicts typed by the ``TypedDict`` models in ``capsulate.models``, written from the API's OpenAPI document.
"""

__version__ = "0.1.2"

from . import models  # noqa: E402
from ._async.capsule import AsyncCapsule  # noqa: E402
from ._async.client import AsyncCapsulate, AsyncCapsules  # noqa: E402
from ._async.surfaces import AsyncBrowser, AsyncPhone  # noqa: E402
from ._sync.capsule import Capsule  # noqa: E402
from ._sync.client import Capsulate, Capsules  # noqa: E402
from ._sync.surfaces import Browser, Phone  # noqa: E402
from ._util import DESKTOP_SCREEN_SIZES, WINDOWS_DESKTOP_SCREEN_SIZES  # noqa: E402
from .errors import CapsulateAuthError, CapsulateError, WebhookVerificationError  # noqa: E402
from .types import HandbackResult, RunArtifact, RunReport, RunStep, Selector, TaskFile  # noqa: E402
from .webhook import verify_webhook  # noqa: E402

__all__ = [
    "DESKTOP_SCREEN_SIZES",
    "WINDOWS_DESKTOP_SCREEN_SIZES",
    "AsyncBrowser",
    "AsyncCapsule",
    "AsyncCapsulate",
    "AsyncCapsules",
    "AsyncPhone",
    "Browser",
    "Capsule",
    "Capsulate",
    "CapsulateAuthError",
    "CapsulateError",
    "Capsules",
    "HandbackResult",
    "Phone",
    "RunArtifact",
    "RunReport",
    "RunStep",
    "TaskFile",
    "Selector",
    "WebhookVerificationError",
    "__version__",
    "models",
    "verify_webhook",
]
