"""Two surfaces of a capsule beside its screen: the agent's browser and the phone of an Android capsule.

This file is the source of ``capsulate/_sync/surfaces.py``: ``tools/unasync.py`` writes it.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any, Dict, Mapping, Optional, Sequence, Union

from .._http import Request, enc
from .._util import drop_none, shot
from ..errors import CapsulateError
from ..models import (
    ElementActionResult,
    FindElementResult,
    InputResult,
    PenResult,
    ScreenInfoResult,
    ScreenshotResult,
    ScreenSizeResult,
    TouchResult,
    UIElement,
    UITreeResult,
    WaitElementResult,
)
from ..types import Selector

if TYPE_CHECKING:  # pragma: no cover
    from .client import AsyncCapsulate

#: How long a phone call waits, at most, for a phone that is still waking up (BUG-73): right after a take from the
#: warm pool the phone needs a few seconds, after a cold create up to about 25 s. The API answers 503
#: ``phone_not_ready`` with a Retry-After then, having done nothing, and the call waits and tries again.
PHONE_READY_WAIT_SEC = 60.0


class AsyncBrowser:
    """The agent's own Chrome inside a desktop capsule, over the Chrome DevTools Protocol, at page speed, while a
    person watches the same screen. Read the page as an outline with refs, then act by ref::

        page = await box.browser.snapshot(interactive=True)
        await box.browser.click(ref="e5")

    Every call is POST /sessions/{id}/browser/{verb}; a page error is a CapsulateError 422 ``browser_error``. Name an
    element by ``ref`` (from ``snapshot``, best), a CSS ``selector``, or its visible ``text``."""

    def __init__(self, client: AsyncCapsulate, session_id: str) -> None:
        self._c = client
        self.session_id = session_id

    async def run(self, verb: str, body: Optional[Mapping[str, Any]] = None) -> Dict[str, Any]:
        """Run any browser verb with its own fields and return its ``result`` (the methods below are shorthands)."""
        path = f"/sessions/{enc(self.session_id)}/browser/{enc(verb)}"
        r = await self._c._send(Request("POST", path, body=dict(body or {})))
        return dict((r or {}).get("result") or {})

    async def open(self, url: Optional[str] = None, *, timeout_ms: Optional[int] = None) -> Dict[str, Any]:
        """Start the agent's Chrome if needed; with a url, load it and wait for it."""
        return await self.run("open", drop_none({"url": url, "timeoutMs": timeout_ms}))

    async def navigate(self, url: str, *, tab: Optional[str] = None, timeout_ms: Optional[int] = None) -> Dict[str, Any]:
        """Load a url in the current tab (or ``tab``) and wait for it."""
        return await self.run("navigate", drop_none({"url": url, "tab": tab, "timeoutMs": timeout_ms}))

    async def tabs(self, action: Optional[str] = None, *, tab: Optional[str] = None, url: Optional[str] = None) -> Dict[str, Any]:
        """List the tabs, or ``new``, ``select`` or ``close`` one."""
        return await self.run("tabs", drop_none({"action": action, "tab": tab, "url": url}))

    async def snapshot(self, *, interactive: Optional[bool] = None, max: Optional[int] = None, tab: Optional[str] = None) -> Dict[str, Any]:
        """The page as an outline of elements with refs (``items``); ``interactive`` keeps only what can be clicked or
        typed into."""
        return await self.run("snapshot", drop_none({"interactive": interactive, "max": max, "tab": tab}))

    async def click(
        self,
        target: Optional[Mapping[str, str]] = None,
        *,
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        text: Optional[str] = None,
        clicks: Optional[int] = None,
        button: Optional[str] = None,
        settle_ms: Optional[int] = None,
        tab: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Click an element with real mouse events at its centre; returns it and the page after the click."""
        body = {**_target(target, ref, selector, text), **drop_none({"clicks": clicks, "button": button, "settleMs": settle_ms, "tab": tab})}
        return await self.run("click", body)

    async def fill(
        self,
        value: str,
        target: Optional[Mapping[str, str]] = None,
        *,
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        text: Optional[str] = None,
        submit: Optional[bool] = None,
        settle_ms: Optional[int] = None,
        tab: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Type ``value`` into a field, replacing what is there; ``submit`` presses Enter after. Never echoed back."""
        body = {**_target(target, ref, selector, text), "value": value, **drop_none({"submit": submit, "settleMs": settle_ms, "tab": tab})}
        return await self.run("fill", body)

    async def select(
        self,
        option: str,
        target: Optional[Mapping[str, str]] = None,
        *,
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        text: Optional[str] = None,
        tab: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Choose an option of a <select> by value or label."""
        body = {**_target(target, ref, selector, text), "option": option, **drop_none({"tab": tab})}
        return await self.run("select", body)

    async def press(self, *keys: str) -> Dict[str, Any]:
        """Press keys: ``"Enter"``, ``"Tab"``, ``"Escape"``, ``"ArrowDown"``, a single character..."""
        return await self.run("press", {"keys": list(keys)})

    async def scroll(
        self,
        target: Optional[Mapping[str, str]] = None,
        *,
        dy: Optional[int] = None,
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        text: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Scroll by ``dy`` pixels, or bring an element into view."""
        return await self.run("scroll", {**_target(target, ref, selector, text, required=False), **drop_none({"dy": dy})})

    async def wait(
        self,
        target: Optional[Mapping[str, str]] = None,
        *,
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        text: Optional[str] = None,
        state: Optional[str] = None,
        timeout_ms: Optional[int] = None,
        tab: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Wait until an element (or text) appears, or with ``state="hidden"`` goes away. Without one: page loaded."""
        body = {**_target(target, ref, selector, text, required=False), **drop_none({"state": state, "timeoutMs": timeout_ms, "tab": tab})}
        return await self.run("wait", body)

    async def text(
        self,
        target: Optional[Mapping[str, str]] = None,
        *,
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        max: Optional[int] = None,
        tab: Optional[str] = None,
    ) -> Dict[str, Any]:
        """The page's text, or one element's."""
        body = {**_target(target, ref, selector, None, required=False), **drop_none({"max": max, "tab": tab})}
        return await self.run("text", body)

    async def eval(self, expression: str, *, timeout_ms: Optional[int] = None, tab: Optional[str] = None) -> Any:
        """Evaluate a JavaScript expression in the page and return its JSON value."""
        r = await self.run("eval", drop_none({"expression": expression, "timeoutMs": timeout_ms, "tab": tab}))
        return r.get("value")

    async def screenshot(
        self, *, format: Optional[str] = None, quality: Optional[int] = None, full_page: Optional[bool] = None, tab: Optional[str] = None
    ) -> Dict[str, Any]:
        """A screenshot of the page: JPEG (default, quality 70) or PNG, base64 in ``base64``."""
        return await self.run("screenshot", drop_none({"format": format, "quality": quality, "fullPage": full_page, "tab": tab}))


def _target(
    target: Optional[Mapping[str, str]], ref: Optional[str], selector: Optional[str], text: Optional[str], *, required: bool = True
) -> Dict[str, Any]:
    t = {**dict(target or {}), **drop_none({"ref": ref, "selector": selector, "text": text})}
    if required and not t:
        raise ValueError("name the element: ref (from snapshot), selector or text")
    return t


class AsyncPhone:
    """The phone of an Android capsule (FEAT-44): the computer-use verbs with ``surface="android"``, in the phone's own
    pixels (720x1280 by default). A phone request on a capsule without a phone fails (409 ``no_phone``); it never
    falls back to the desktop. A phone still waking up is waited for, up to ``ready_wait`` seconds::

        await box.phone.tap_element({"name": "Settings"})
        await box.phone.back()
    """

    def __init__(self, client: AsyncCapsulate, session_id: str) -> None:
        self._c = client
        self.session_id = session_id
        #: How long each call waits for a waking phone; 0 raises the 503 at once.
        self.ready_wait = PHONE_READY_WAIT_SEC

    async def _post(self, route: str, body: Mapping[str, Any]) -> Any:
        req = Request("POST", f"/sessions/{enc(self.session_id)}/{route}", body={"sessionId": self.session_id, "surface": "android", **body})
        started = self._c._clock()
        while True:
            try:
                return await self._c._send(req)
            except CapsulateError as e:
                # Only a 503 with a Retry-After is "not up yet, nothing done": a refusal (409 no_phone) or a failure
                # (502) comes back at once.
                if e.status != 503 or e.retry_after_sec is None:
                    raise
                if self._c._clock() - started + e.retry_after_sec > self.ready_wait:
                    raise
                await self._c._sleep(e.retry_after_sec)

    async def screenshot(self, **opts: Any) -> ScreenshotResult:
        """The phone's screen as PNG (or ``format="jpeg"``, ``scale``, a region), in the phone's pixels."""
        res: ScreenshotResult = await self._post("screenshot", drop_none(opts))
        return res

    async def tap(self, x: int, y: int, *, count: int = 1, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None) -> InputResult:
        res: InputResult = await self._post("click", {"x": x, "y": y, "button": "left", "count": count, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def long_press(self, x: int, y: int, *, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None) -> InputResult:
        """Press and hold at (x, y), as a finger does to open a context menu."""
        res: InputResult = await self._post("click", {"x": x, "y": y, "button": "right", "count": 1, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def swipe(
        self, x1: int, y1: int, x2: int, y2: int, *, hold: bool = False, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None
    ) -> InputResult:
        """Swipe from (x1, y1) to (x2, y2); ``hold`` presses and holds first (moves an app icon or a list row)."""
        body = {"x1": x1, "y1": y1, "x2": x2, "y2": y2, "button": "right" if hold else "left", **shot(screenshot, screenshot_delay_ms)}
        res: InputResult = await self._post("drag", body)
        return res

    async def stroke(
        self,
        points: Sequence[Sequence[float]],
        *,
        smooth: bool = False,
        closed: bool = False,
        step_ms: Optional[int] = None,
        hold: bool = False,
        screenshot: bool = False,
        screenshot_delay_ms: Optional[int] = None,
    ) -> InputResult:
        """A finger along a path: pressed at the first point, released at the last."""
        pts = [list(p) for p in points]
        first = pts[0] if pts else [0, 0]
        last = pts[-1] if pts else [0, 0]
        body: Dict[str, Any] = {"x1": first[0], "y1": first[1], "x2": last[0], "y2": last[1], "path": pts}
        if smooth:
            body["smooth"] = True
        if closed:
            body["closed"] = True
        if step_ms:
            body["stepMs"] = step_ms
        body["button"] = "right" if hold else "left"
        res: InputResult = await self._post("drag", {**body, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def pen(self, *, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None, **options: Any) -> PenResult:
        """A stylus stroke on the phone (FEAT-77), the desktop pen's options in the phone's pixels."""
        res: PenResult = await self._post("pen", {**drop_none(options), **shot(screenshot, screenshot_delay_ms)})
        return res

    async def touch(self, gesture: Optional[str] = None, *, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None, **options: Any) -> TouchResult:
        """One to ten fingers on the phone (FEAT-90): a gesture or ``contacts``, as the desktop's ``touch``."""
        res: TouchResult = await self._post("touch", {**drop_none({"gesture": gesture, **options}), **shot(screenshot, screenshot_delay_ms)})
        return res

    async def scroll(self, x: int, y: int, dx: int, dy: int, *, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None) -> InputResult:
        """Scroll the content at (x, y): positive ``dy`` shows what is below, positive ``dx`` the right."""
        res: InputResult = await self._post("scroll", {"x": x, "y": y, "dx": dx, "dy": dy, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def type(self, text: str, *, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None) -> InputResult:
        """Type into the focused field: plain ASCII as key presses, anything else (any script, emoji) pasted."""
        res: InputResult = await self._post("type", {"text": text, **shot(screenshot, screenshot_delay_ms)})
        return res

    async def key(self, *keys: str, screenshot: bool = False, screenshot_delay_ms: Optional[int] = None) -> InputResult:
        """Press keys in order: ``back``, ``home``, ``recents``, ``power``, ``volume_up``, ``enter``, ``backspace``,
        arrows, letters, chords (``ctrl+a``)."""
        if not keys:
            raise ValueError("key needs at least one key")
        res: InputResult = await self._post("key", {"keys": list(keys), **shot(screenshot, screenshot_delay_ms)})
        return res

    async def back(self) -> InputResult:
        return await self.key("back")

    async def home(self) -> InputResult:
        return await self.key("home")

    async def recents(self) -> InputResult:
        return await self.key("recents")

    async def ui_tree(self, *, max_depth: Optional[int] = None, interesting: Optional[bool] = None) -> UITreeResult:
        """The phone's element tree (backend ``android``), in the phone's pixels."""
        res: UITreeResult = await self._post("ui_tree", drop_none({"maxDepth": max_depth, "interesting": interesting}))
        return res

    async def find_element(self, selector: Selector, *, limit: Optional[int] = None) -> FindElementResult:
        """Elements matching a selector; ``name`` also matches an Android resource id (``com.android.settings:id/search``)."""
        res: FindElementResult = await self._post("find_element", drop_none({"selector": dict(selector), "limit": limit}))
        return res

    async def wait_element(self, selector: Selector, *, timeout_ms: Optional[int] = None) -> WaitElementResult:
        res: WaitElementResult = await self._post("wait_element", drop_none({"selector": dict(selector), "timeoutMs": timeout_ms}))
        return res

    async def element_action(
        self, action: str, selector: Selector, *, value: Optional[str] = None, index: Optional[int] = None
    ) -> ElementActionResult:
        """``invoke``, ``select``, ``toggle``, ``expand`` and ``focus`` tap the element; ``set_value`` and ``clear``
        type into it; ``scroll_into_view`` swipes until it shows. Raises CapsulateError 422 (``not_found`` or
        ``unsupported``)."""
        res: ElementActionResult = await self._post(f"element/{enc(action)}", drop_none({"selector": dict(selector), "value": value, "index": index}))
        return res

    async def tap_element(self, selector: Selector, *, wait_ms: int = 10000) -> UIElement:
        """Find an element (waiting up to ``wait_ms``) and tap its centre; returns it."""
        w = await self.wait_element(selector, timeout_ms=wait_ms)
        el = w.get("element")
        if not w.get("found") or not el:
            msg = f"no element on the phone matches {json.dumps(dict(selector), sort_keys=True)}"
            raise CapsulateError(msg, status=404, body={"error": "not_found", "message": msg}, request=("POST", "wait_element"))
        await self.tap(int(el["cx"]), int(el["cy"]))
        return el

    async def screen_info(self) -> ScreenInfoResult:
        """The phone's screen size and the app in front (``activeWindow.title`` is its package)."""
        res: ScreenInfoResult = await self._post("screen", {})
        return res

    async def set_screen(self, size: Union[str, Mapping[str, int]]) -> ScreenSizeResult:
        """Change the phone's screen size (FEAT-59): a preset (``phone``, ``phone-large``, ``tablet``,
        ``tablet-landscape``) or ``{"width", "height", "dpi"}``. The screen goes dark for a few seconds; apps keep
        running and the size stays with the capsule."""
        body: Dict[str, Any] = {"preset": size} if isinstance(size, str) else dict(size)
        res: ScreenSizeResult = await self._post("screen/size", body)
        return res


__all__ = ["PHONE_READY_WAIT_SEC", "AsyncBrowser", "AsyncPhone"]
