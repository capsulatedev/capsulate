"""The API's answers as TypedDicts. Written by tools/gen_models.py from docs/api/openapi.yaml: do not edit.

Answers are plain dicts at runtime; these types tell an editor and a type checker which keys to expect. A key the
API documents as always present is required here; any other key may be missing, so read it with ``.get()``.
"""

# fmt: off
# ruff: noqa: E501

from __future__ import annotations

from typing import Any, Dict, List, Literal, TypedDict, Union

#: A capsule's lifecycle state.
CapsuleStatus = Literal['PENDING', 'PROVISIONING', 'ACTIVE', 'SUSPENDED', 'DESTROYING', 'DESTROYED', 'ERROR']

#: What the request acts on. desktop, the default, is the capsule's screen. android is the phone of an Android
#: capsule, in the phone's own pixels (720x1280 by default): taps, typing (any script), keys (back, home, recents,
#: enter, ctrl+a...), swipes, its element tree (backend android) and its screenshots. A right click is a long
#: press, a right drag presses and holds before it moves. The phone is never a fallback for the desktop: a phone
#: request on a capsule without one fails with 409 and error no_phone. A phone that is still waking up (a few
#: seconds after a take from the warm pool, up to about 25 s after a cold create) answers 503 with error
#: phone_not_ready and a Retry-After in seconds, having done nothing: try again after it (the SDK does).
Surface = Literal['desktop', 'android']

MouseButton = Literal['left', 'right', 'middle']

#: A value along the path, one number for the whole stroke or values spread evenly from its start to its end.
PenCurve = Union[float, List[float]]

Permission = Literal['read-only', 'interactive']


class ControlStatusLesson(TypedDict, total=False):
    """A lesson recording this screen, so every console (a console link's too) shows it. No title or id: a console
    link can be shared."""

    status: Literal['recording', 'paused']
    mode: Literal['human', 'ai']
    #: What captures a person's input; left out while it starts.
    recorder: Literal['xrecord', 'llhook', 'none']


class ControlStatus(TypedDict, total=False):
    """Who drives a desktop capsule's shared screen."""

    sessionId: str
    state: Literal['free', 'agent', 'human']
    #: Who made the latest change: agent, owner, link or system.
    by: str
    #: What the AI asked a person to do
    note: str
    #: True while the AI waits for a person to hand the screen back.
    handoff: bool
    since: str
    #: When the AI's hold ends without further input.
    leaseUntil: str
    #: Increases on every change.
    version: int
    #: How the AI's input plays on this screen; left out when fast.
    pace: Literal['natural', 'presentation']
    #: Visible mode: the person wants to watch the whole task, so the AI does every step on the screen; left out
    #: when off.
    visible: bool
    #: How carefully the AI checks its work: quick (plan, run it in one go, look only when needed) or careful
    #: (check after every step); left out when balanced.
    care: Literal['quick', 'careful']
    #: A lesson recording this screen, so every console (a console link's too) shows it. No title or id: a console
    #: link can be shared.
    lesson: ControlStatusLesson


_ControlRequestKeys = TypedDict('_ControlRequestKeys', {'as': "Literal['person', 'agent']"}, total=False)


class ControlRequest(_ControlRequestKeys, total=False):
    note: str
    #: On /control/handoff: mail the capsule's owner the note and a one-tap link to the screen. Default true.
    notify: bool


class HandoffResult(ControlStatus, total=False):
    """The answer to /control/handoff."""

    #: A control link to the live screen for 30 minutes (no sign-in, works on a phone). Left out when the capsule
    #: cannot give one, such as a Windows capsule without a seat for its owner.
    link: str
    linkExpiresAt: str
    #: True when the owner is being mailed: not with notify false, nor within two minutes of the capsule's last
    #: mail, nor past 20 an hour for one owner.
    emailed: bool


class _AskRequestBase(TypedDict):
    question: str
    #: The fixed answers, each different.
    options: List[str]


class AskRequest(_AskRequestBase, total=False):
    #: How long the question stays open.
    ttlSec: int
    #: Mail the capsule's owner the question and a one-tap answer link. Default true.
    notify: bool


class AskStatus(TypedDict, total=False):
    askId: str
    sessionId: str
    question: str
    options: List[str]
    status: Literal['open', 'answered', 'cancelled', 'expired']
    #: The chosen answer
    answer: str
    #: owner: through the app or the API; link: through the answer link.
    answeredBy: Literal['owner', 'link']
    answeredAt: str
    createdAt: str
    expiresAt: str
    #: Only in the answer to POST /ask: the one-tap answer page, valid while the question is open. A credential:
    #: share it only with the person who should answer.
    link: str
    #: Only in the answer to POST /ask: true when the owner is being mailed.
    emailed: bool


class AskWaitResult(TypedDict, total=False):
    #: False when the wait timed out with the question still open.
    changed: bool
    ask: AskStatus


class ConsoleLink(TypedDict, total=False):
    #: Opens the live screen. A credential until it expires or is revoked.
    url: str
    token: str
    mode: Literal['view', 'control']
    expiresAt: str


class _ErrorBase(TypedDict):
    #: A human-readable error message.
    error: str


class Error(_ErrorBase, total=False):
    #: A stable machine-readable code, present on authentication errors (`unauthorized`, `forbidden`) and on launch
    #: failures.
    code: str


class CreateCapsuleRequestScreen(TypedDict):
    """A desktop's screen size: on Linux 1024x768, 1280x720, 1280x800, 1280x1024, 1366x768, 1440x900, 1600x900,
    1680x1050, 1920x1080, 1920x1200, 2560x1440 or 2560x1600; on Windows 1024x768, 1280x800, 1280x1024, 1440x900,
    1680x1050, 1920x1080 or 1920x1200. A desktop starts at 1280x800 (the size computer-use models click most
    accurately on); with screen it switches right after the take, before `onStart`, a recording and the
    receipt's baseline. The capsule keeps the size after a restart, a wake and a launch from its snapshot.
    Desktop image 2.6.0 and later; a snapshot of an older desktop keeps 1280x800 (screen info shows the size it
    has). Other sizes, and screen on a capsule that is no desktop (or an Android capsule), are a 400. Change it
    later with `POST /sessions/{sessionId}/screen/size`."""

    width: int
    height: int


class CreateCapsuleRequest(TypedDict, total=False):
    """templateId and size are required unless skill names a skill whose environment gives them."""

    #: Template to boot. Accepts a short alias or a full golden id. Aliases: * `ubuntu`: the latest headless Ubuntu
    #: (`ubuntu-22.04-headless`) * `ubuntu-desktop`: the latest desktop Ubuntu (`ubuntu-22.04-desktop`) *
    #: `ubuntu-22.04`: a pinned version (headless) * `windows`, `windows-server`: Windows Server desktop (`windows-
    #: server-2022-desktop`), invited testers only No `-desktop` suffix means headless. A full golden id, a
    #: software-bundle id or a saved-template id also works and passes through unchanged.
    templateId: str
    #: Resource size code. `1c2g` is the default in the CLI and the dashboard; `2c4g` and `4c8g` are available.
    size: str
    #: Team that owns and pays for the capsule. Optional when authenticating with an API key: the key is bound to a
    #: single team, so teamId defaults to that team. Required for user-token callers who belong to more than one
    #: team.
    teamId: str
    #: Region code from the template's availability (hel1 Helsinki, fsn1 Falkenstein) or an ISO-3166 alpha-2
    #: country code (FI, DE). Omit it, or send auto, for automatic placement. An unknown region is a 400.
    region: str
    #: Marketplace bundle id to launch from.
    bundleId: str
    #: Snapshot or saved-template id to restore/clone from.
    snapshotId: str
    #: Persistent volume ids to attach once the capsule is ACTIVE.
    volumeIds: List[str]
    #: Environment variables injected before onStart runs (at most 100; names are letters, digits and `_`, not
    #: starting with a digit). Values are visible to anything that runs inside the capsule, so keep secrets out of
    #: them. The dashboard fills them from a pasted or imported `.env` file.
    env: Dict[str, str]
    #: Shell script run once the capsule is ACTIVE.
    onStart: str
    #: Shell script run just before teardown.
    onDestroy: str
    #: Record the screen from the moment the capsule is ready (Linux desktops). Leave it out to take the server's
    #: default for a desktop run; false turns recording off. Persistent computers record only when this is true.
    record: bool
    #: The frame rate of the capsule's recordings, 1 to 30 frames a second (8 when absent): the one the launch
    #: starts, and any started later without its own fps. 30 plays a pen stroke, a game or a scroll smoothly; it
    #: takes up to about four times the CPU of 8 and, with fast motion, more space.
    recordFps: int
    #: Take a receipt of what the run changes on the computer (Linux capsules): `GET /sessions/{sessionId}/changes`
    #: reads it, and the result page shows it. Leave it out to take the server's default (on for Linux desktop runs
    #: when `GET /recordings/policy` says `receipts`); false takes none.
    receipt: bool
    #: The computer's time zone, an IANA name. Linux capsules; Windows (set as its Windows time zone, a name
    #: Windows has none for is a 400) and Android (the phone and the computer it runs on). Set before `onStart`
    #: runs. An unknown name is a 400.
    timezone: str
    #: The computer's language and formats as a language and a country (`fa_IR`, `tr_TR`, `ja_JP`; `fa-IR` works
    #: too; always UTF-8). Linux capsules: it becomes the system's default, commands get it as `LANG`, and a
    #: desktop's session starts again in it (the screen keeps running). Anything else, and any locale on Windows or
    #: Android for now, is a 400.
    locale: str
    #: The desktop's keyboard layout as XKB names it, with a variant in brackets (`ir`, `tr`, `de(nodeadkeys)`):
    #: how the person's console and the applications read keys. Typing through the API writes any script whatever
    #: the layout. Linux desktops (Windows and Android answer 400 for now).
    keyboard: str
    #: A desktop's screen size: on Linux 1024x768, 1280x720, 1280x800, 1280x1024, 1366x768, 1440x900, 1600x900,
    #: 1680x1050, 1920x1080, 1920x1200, 2560x1440 or 2560x1600; on Windows 1024x768, 1280x800, 1280x1024, 1440x900,
    #: 1680x1050, 1920x1080 or 1920x1200. A desktop starts at 1280x800 (the size computer-use models click most
    #: accurately on); with screen it switches right after the take, before `onStart`, a recording and the
    #: receipt's baseline. The capsule keeps the size after a restart, a wake and a launch from its snapshot.
    #: Desktop image 2.6.0 and later; a snapshot of an older desktop keeps 1280x800 (screen info shows the size it
    #: has). Other sizes, and screen on a capsule that is no desktop (or an Android capsule), are a 400. Change it
    #: later with `POST /sessions/{sessionId}/screen/size`.
    screen: CreateCapsuleRequestScreen
    #: Your own SSH public key; a password/key is generated otherwise.
    ephemeralPublicKey: str
    #: Launch a skill's environment (a skill name, or its id skl_...): what the request leaves out comes from the
    #: skill, and the skill's setup procedure runs once the capsule is ACTIVE.
    skill: str
    #: With skill, launch this version (default the current one).
    skillVersion: int
    #: Keep this computer: no time limit, it goes to sleep after `idleMinutes` without use and wakes on the next
    #: call to it (a command, a file, computer use, a console token or a console link). Asleep, only its disk and
    #: memory are billed (`capsule.storage`). Linux only, and only for a team whose plan includes persistent
    #: computers (support turns them on); otherwise `403`. A wake counts toward the team's `maxConcurrent` and may
    #: go over it by `maxPersistent` (see `GET /limits`); past that it answers `403`. When a plan ends, the team
    #: keeps its persistent computers, but those beyond the new `maxPersistent` (the newest first) stay asleep and
    #: their wake answers `403` until the team deletes one or takes a plan that includes them.
    persistent: bool
    #: With persistent, minutes without use before the computer sleeps (default 15). A running command, a run, a
    #: lesson, a console or SSH connection, or a busy guest keeps it awake.
    idleMinutes: int
    #: End this capsule this many minutes after it starts. It only shortens your team's own capsule lifetime (`GET
    #: /limits`), never lengthens it; the answer's `expiresAt` says when it ends. Not with `persistent` (400). Demo
    #: links send their `ttlMinutes` here.
    lifetimeMinutes: int
    egress: EgressPolicy
    #: When the launch answers. `exec` (the default for a plain headless launch): as soon as commands and files
    #: work, while the capsule's SSH login and forward finish in the background, usually within a fraction of a
    #: second; the capsule then carries `ready` until they have. `ssh`: only once SSH works. Desktops, a launch
    #: with your own `ephemeralPublicKey` and a launch with env, onStart, onDestroy, volumes, a snapshot, a bundle,
    #: a skill, a recording or persistent always answer once everything works. Calls that need the login (console,
    #: console links, port forwards, guest secrets, sharing, snapshots, volumes) wait for it by themselves.
    waitFor: Literal['exec', 'ssh']


class _ReadinessBase(TypedDict):
    #: Commands and files work.
    exec: bool
    #: The SSH login and its forward work.
    ssh: bool
    #: The console and console links work.
    console: bool


class Readiness(_ReadinessBase, total=False):
    """Present only on a capsule that answered before its SSH login was ready (`waitFor: exec`): while it is still
    finishing, and when finishing failed. Absent means everything works. Commands and files work as soon as the
    launch answers. A call that needs the login waits for it, and answers `503` when it failed; destroy the
    capsule and launch another."""

    #: Why the login or the forward could not be set up.
    error: str


class EgressPolicy(TypedDict):
    """Network allowlist for the capsule's outbound connections. The capsule can open connections only to the
    destinations listed; everything else is dropped on the node, including connections the guest opened before
    the capsule was handed out. An empty list takes the capsule off the internet. Leave `egress` out for the
    default network (the internet, minus private ranges, cloud metadata and outbound SMTP, which no capsule can
    reach and no list can open). A restore (a launch with `snapshotId`) that leaves `egress` out keeps the list
    of the capsule the snapshot was taken from; send `egress` to set another. Names: the capsule resolves names
    only through the node, whatever resolver it asks, and only the names the list holds (anything else is
    answered REFUSED, so DNS cannot carry data out either). A listed name opens the addresses it resolves to for
    at least five minutes and as long as the answer's TTL (capped at one hour); connections opened meanwhile
    keep working after that. A list of addresses and ranges only resolves no names. Not affected: the console,
    computer use, the shared screen and replies to connections made into the capsule. A launch the region cannot
    enforce a list for is refused with `unavailable`, never started without it."""

    #: IPv4 addresses (`203.0.113.7`), CIDR ranges (`203.0.113.0/24`), domain names (`pypi.org`, that name only)
    #: and wildcards (`*.pythonhosted.org`, every name below it, not the name itself), at most 64 after duplicates
    #: and covered entries are folded. Private, tailnet, link-local and reserved ranges are refused, as are IPv6,
    #: ports and wildcards over a whole top-level domain (`*.com`).
    allow: List[str]


class _SkillLaunchBase(TypedDict):
    skillId: str
    name: str
    version: int


class SkillLaunch(_SkillLaunchBase, total=False):
    """How a launch for a skill went. The capsule is created either way."""

    #: The setup procedure the launch ran.
    setup: str
    setupResult: RunStepResult


class _CapsuleBase(TypedDict):
    sessionId: str
    status: CapsuleStatus


class Capsule(_CapsuleBase, total=False):
    userId: str
    teamId: str
    templateId: str
    size: str
    region: str
    ephemeralUsername: str
    #: The capsule's SSH private key, in the launch's answer only. Reading a capsule back (`GET
    #: /sessions/{sessionId}`) with an API key leaves it out, whatever the key's scopes; `POST
    #: /sessions/{sessionId}/credentials/reset` (`capsule:exec`) gives a new one.
    ephemeralSshKey: str
    #: The desktop's password, in the launch's answer only. Reading a capsule back with an API key leaves it out,
    #: whatever the key's scopes.
    ephemeralPassword: str
    connectionHost: str
    connectionPort: int
    connectionPortSsh: int
    privateIp: str
    workerId: str
    guacamoleUrl: str
    customPorts: List[PortForward]
    #: The console shows the live shared screen, the screen the AI drives, so console links, control and the live
    #: overlay apply. True for every Linux desktop and for a Windows desktop on its VM screen; a Windows capsule
    #: without it has an RDP console, a separate session.
    sharedScreen: bool
    #: A persistent computer (see `CreateCapsuleRequest.persistent`). While it sleeps its status is `SUSPENDED`;
    #: any call to it wakes it, within the team's plan and its cap plus its persistent allowance.
    persistent: bool
    #: With persistent, minutes without use before it sleeps.
    idleMinutes: int
    skill: SkillLaunch
    egress: EgressPolicy
    ready: Readiness
    #: The capsule's result page in the dashboard (`GET /sessions/{sessionId}/result` in the API).
    resultUrl: str
    #: The capsule's screen is recorded (see `CreateCapsuleRequest.record`).
    recorded: bool
    createdAt: str
    expiresAt: str


class _ExecRequestBase(TypedDict):
    sessionId: str
    #: The command as an argv array (not a shell string).
    cmd: List[str]


class ExecRequest(_ExecRequestBase, total=False):
    stdin: str
    cwd: str
    timeoutSec: int


class _ExecResultBase(TypedDict):
    stdout: str
    stderr: str
    exitCode: int


class ExecResult(_ExecResultBase, total=False):
    durationMs: int
    truncated: bool
    timedOut: bool
    outputDir: str


class _FileUploadRequestBase(TypedDict):
    sessionId: str
    path: str
    #: Base64-encoded file contents.
    contentB64: str


class FileUploadRequest(_FileUploadRequestBase, total=False):
    #: Octal file mode, e.g. "0644".
    mode: str


class _FileWriteResultBase(TypedDict):
    path: str


class FileWriteResult(_FileWriteResultBase, total=False):
    bytesWritten: int


class _FileReadResultBase(TypedDict):
    path: str
    #: Base64-encoded file contents.
    contentB64: str


class FileReadResult(_FileReadResultBase, total=False):
    size: int
    truncated: bool


class _EnvRequestBase(TypedDict):
    sessionId: str
    vars: Dict[str, str]


class EnvRequest(_EnvRequestBase, total=False):
    #: Store write-only (not returned in reads).
    secret: bool


class EnvSetResult(TypedDict, total=False):
    #: How many variables the call set.
    applied: int


class SessionIdBody(TypedDict):
    sessionId: str


class ScreenshotRequest(TypedDict, total=False):
    """Every field is optional. Without any, the whole screen comes back as PNG."""

    surface: Surface
    sessionId: str
    #: png (the default) or jpeg.
    format: Literal['png', 'jpeg']
    #: The JPEG quality (default 75).
    quality: int
    #: Shrink the image to this fraction of the screen.
    scale: float
    #: The left edge of a region to capture instead of the whole screen.
    x: int
    #: The top edge of that region.
    y: int
    #: The region's width; w and h greater than 0 capture only that region.
    w: int
    #: The region's height.
    h: int


class _ScreenshotResultBase(TypedDict):
    #: Base64-encoded image.
    imageB64: str


class ScreenshotResult(_ScreenshotResultBase, total=False):
    #: The image's width in pixels, after any scale.
    width: int
    #: The image's height in pixels, after any scale.
    height: int
    format: Literal['png', 'jpeg']
    #: The scale applied; left out for 1.
    scale: float
    #: The part of the screen captured; left out for the whole screen. A point (x, y) in the image is at (region.x
    #: + x / scale, region.y + y / scale) on the screen.
    region: Rect


class Rect(TypedDict, total=False):
    """A rectangle in screen pixels."""

    x: int
    y: int
    w: int
    h: int


class InputResult(TypedDict, total=False):
    ok: bool
    #: Present only when the request set `screenshot: true`. The desktop frame captured after the action
    #: (act→observe in one round-trip).
    screenshot: ScreenshotResult


class RunStepResult(TypedDict, total=False):
    """What one step of a run did. result is exactly what the step's own endpoint answers."""

    #: The step's index in the run
    i: int
    do: str
    ok: bool
    #: The step's own endpoint's answer
    result: Any
    #: For a failed step
    status: int
    #: For a failed step, a machine code: human_in_control, browser_error, not_found, unsupported, failed
    code: str
    error: str
    expect: RunStepResult
    ms: int


class UIElement(TypedDict, total=False):
    """One accessible UI element with on-screen bounds and a click-ready center."""

    role: str
    name: str
    value: str
    x: int
    y: int
    w: int
    h: int
    #: center X (click target)
    cx: int
    #: center Y (click target)
    cy: int
    #: Such as enabled, visible, focused, focusable, selected, checked, expanded; occluded when another window
    #: covers it, offscreen when it is not on the screen (scrolled out, in a closed menu): a click at its center
    #: would land elsewhere
    states: List[str]


class UINode(TypedDict, total=False):
    """A UIElement plus its children, the recursive accessibility tree."""

    role: str
    name: str
    value: str
    x: int
    y: int
    w: int
    h: int
    cx: int
    cy: int
    states: List[str]
    children: List[UINode]


class ElementSelector(TypedDict, total=False):
    """Match an element by any combination of role / name / value text."""

    #: Matched across the Linux and Windows names: "push button", "Edit" and "textbox" all work
    role: str
    name: str
    #: match against name OR value
    text: str
    exact: bool
    state: str


class _ElementActionRequestBase(TypedDict):
    selector: ElementSelector


class ElementActionRequest(_ElementActionRequestBase, total=False):
    surface: Surface
    #: The text for set_value. For select, the name of the option to choose inside the element (a combo box or a
    #: list); without it, select selects the element itself.
    value: str
    #: Only within this window (a part of its title).
    window: str
    #: Which match, when several do (0, the first, in find_element's order).
    index: int


class _ElementActionResultBase(TypedDict):
    #: AT-SPI on Linux, UI Automation on Windows
    backend: Literal['atspi', 'uia']
    ok: bool


class ElementActionResult(_ElementActionResultBase, total=False):
    #: How it was done: pattern (a UI Automation pattern), action, text, value or select (AT-SPI), keyboard (typed
    #: into the focused element), focus, scroll, or already (the element was in that state).
    method: str
    #: The element as it is afterwards (its value, and states such as checked, expanded, selected and focused).
    element: UIElement


class WindowActionRequest(TypedDict, total=False):
    """A top-level window, by id or by title (one of the two is needed); move takes x and y, resize w and h."""

    #: The window's id from the window list (POST /windows)
    id: str
    #: A part of the window's title, any case
    title: str
    #: For move: the new left edge
    x: int
    #: For move: the new top edge
    y: int
    #: For resize: the new width, at least 50
    w: int
    #: For resize: the new height, at least 50
    h: int


class _WindowActionResultBase(TypedDict):
    ok: bool


class WindowActionResult(_WindowActionResultBase, total=False):
    #: The window as it is afterwards; left out after close.
    window: WindowInfo


class WindowInfo(TypedDict, total=False):
    """One top-level window."""

    #: Its handle: an X window id on Linux, an HWND on Windows
    id: str
    title: str
    x: int
    y: int
    w: int
    h: int
    active: bool


class _OpenRequestBase(TypedDict):
    #: A URL, a path or an app's name, on one line.
    target: str


class OpenRequest(_OpenRequestBase, total=False):
    #: Left out, it is guessed: a path (/, ~, C:\, \\server) is a file, a scheme (https:, mailto:) or a www. name
    #: is a URL, anything else is an app.
    kind: Literal['url', 'file', 'app']
    #: Wait up to this long for the new window and return it (0, the default, returns at once).
    waitMs: int


class _OpenResultBase(TypedDict):
    ok: bool
    #: What the target was taken for
    kind: Literal['url', 'file', 'app']


class OpenResult(_OpenResultBase, total=False):
    #: The app, desktop entry or handler that was started
    launched: str
    #: The new window, when waitMs was given and one appeared in time.
    window: WindowInfo


class _WaitForRequestBase(TypedDict):
    condition: Literal['present', 'absent', 'enabled', 'text', 'window', 'screen_stable']


class WaitForRequest(_WaitForRequestBase, total=False):
    #: Needed by present, absent and enabled; optional for text.
    selector: ElementSelector
    #: For the element conditions, only within this window; for the window condition, the title (a part of it) to
    #: wait for.
    window: str
    #: For the text condition, what the element's name or value must contain.
    text: str
    #: How long to wait (default 10000).
    timeoutMs: int
    #: For screen_stable, how long nothing may change (default 600).
    stableMs: int


class _WaitForResultBase(TypedDict):
    #: What watched: atspi or uia for elements, wm or uia for a window, screen for screen_stable
    backend: str
    #: Whether the condition held before the timeout
    met: bool
    waitedMs: int


class WaitForResult(_WaitForResultBase, total=False):
    #: The element that matched (present, enabled, text).
    element: UIElement
    #: The window that matched (window).
    window: WindowInfo


class ScreenSizeRequest(TypedDict, total=False):
    """A Linux desktop: a width and a height from the list. A phone: a preset, or a width and height (and
    optionally dpi), not both."""

    #: Phones only.
    preset: Literal['phone', 'phone-large', 'tablet', 'tablet-landscape']
    #: Even number of pixels. A desktop takes 1024x768, 1280x720, 1280x800, 1280x1024, 1366x768, 1440x900,
    #: 1600x900, 1680x1050, 1920x1080, 1920x1200, 2560x1440 or 2560x1600 (width x height).
    width: int
    #: Even number of pixels.
    height: int
    #: Phones only.
    dpi: int
    #: desktop, the capsule's own screen (Linux desktops), or android, an Android capsule's phone. Left out, the
    #: screen the capsule has: the phone on an Android capsule, the desktop's own on any other.
    surface: Literal['desktop', 'android']


class _ScreenSizeResultBase(TypedDict):
    width: int
    height: int
    #: The phone's density, or 96 on a desktop.
    dpi: int
    #: False when the phone already had this size: nothing restarted.
    changed: bool
    #: How long the change took, until the screen showed the phone again.
    tookMs: int


class ScreenSizeResult(_ScreenSizeResultBase, total=False):
    #: The phone preset this size is, when it is one.
    preset: str


class ScreenInfoResultCursor(TypedDict, total=False):
    """Where the pointer is."""

    x: int
    y: int


class _ScreenInfoResultBase(TypedDict):
    width: int
    height: int
    #: Where the pointer is.
    cursor: ScreenInfoResultCursor


class ScreenInfoResult(_ScreenInfoResultBase, total=False):
    #: The window with the focus, when there is one.
    activeWindow: WindowInfo
    #: What the capsule's pen honours, or why it has none.
    pen: PenCaps
    #: Whether the capsule has a touch screen, or why it has none.
    touch: TouchCaps
    #: Whether the capsule has sound (a speaker to capture and a microphone to play into), or why not.
    audio: AudioCaps


class _ActionErrorBase(TypedDict):
    error: Literal['not_found', 'unsupported', 'failed']
    message: str


class ActionError(_ActionErrorBase, total=False):
    """The 422 body of an element action, a window action or an open that could not happen."""

    #: The element or window action asked for
    action: str
    #: For open: what the target was taken for
    kind: Literal['url', 'file', 'app']
    #: For an element action on an element that was found, the element as it is.
    element: UIElement


class _ClickRequestBase(TypedDict):
    sessionId: str
    x: int
    y: int


class ClickRequest(_ClickRequestBase, total=False):
    surface: Surface
    button: MouseButton
    #: Number of clicks (2 = double-click).
    count: int
    #: Glide the pointer to the target along a path in this long first (at most 2000). Left out, the screen's pace
    #: decides (none when fast).
    glideMs: int
    #: Capture a screenshot after the click; returned on InputResult.screenshot. Free, computer-use actions are not
    #: billed.
    screenshot: bool
    #: Settle delay (ms) before that screenshot so it reflects the result. Max 10000.
    screenshotDelayMs: int


class _MoveRequestBase(TypedDict):
    sessionId: str
    x: int
    y: int


class MoveRequest(_MoveRequestBase, total=False):
    #: Glide the pointer to the target along a path in this long first (at most 2000). Left out, the screen's pace
    #: decides (none when fast).
    glideMs: int
    #: Capture a screenshot after the move; returned on InputResult.screenshot.
    screenshot: bool
    #: Settle delay (ms) before that screenshot. Max 10000.
    screenshotDelayMs: int


class _ScrollRequestBase(TypedDict):
    sessionId: str
    x: int
    y: int
    dx: int
    dy: int


class ScrollRequest(_ScrollRequestBase, total=False):
    surface: Surface
    #: Capture a screenshot after the scroll; returned on InputResult.screenshot.
    screenshot: bool
    #: Settle delay (ms) before that screenshot. Max 10000.
    screenshotDelayMs: int


class PenSample(TypedDict, total=False):
    """One sample of a stroke. Any field may be left out and keeps the previous sample's value (the first sample
    starts touching, at pressure 0.5, upright, at height 0.3 when it hovers); t left out is one step at 200
    samples a second after the previous sample."""

    x: float
    y: float
    #: Milliseconds from the stroke's start, never backwards; at most 30000.
    t: float
    #: The tip touches the screen; false is a hover.
    contact: bool
    pressure: float
    #: Degrees; positive leans the top of the pen right.
    tiltX: float
    #: Degrees; positive leans it towards the person.
    tiltY: float
    #: Instead of tiltX and tiltY: 90 is upright.
    altitude: float
    #: With altitude: 0 to 360, 0 to the right, clockwise.
    azimuth: float
    #: Barrel twist, degrees 0 to 360.
    rotation: float
    #: The airbrush wheel.
    wheel: float
    #: A hover's height.
    distance: float
    #: Barrel buttons held at this sample; an empty list releases them.
    buttons: List[int]


_PenRequestTaperKeys = TypedDict('_PenRequestTaperKeys', {'in': 'float'}, total=False)


class PenRequestTaper(_PenRequestTaperKeys, total=False):
    """The pressure ramps up over the first `in` and down over the last `out` of the path."""

    out: float


class PenRequest(TypedDict, total=False):
    """A pen stroke, as samples or as a path with a profile (not both)."""

    surface: Surface
    tool: Literal['pen', 'eraser']
    samples: List[PenSample]
    #: [x, y] points in screen pixels, sub-pixel; at most 1000. One point is a tap.
    path: List[List[float]]
    #: A curve through the points.
    smooth: bool
    #: Back to the first point (at least 3 points).
    closed: bool
    #: Move above the screen without touching.
    hover: bool
    pressure: PenCurve
    #: The pressure ramps up over the first `in` and down over the last `out` of the path.
    taper: PenRequestTaper
    tiltX: PenCurve
    tiltY: PenCurve
    altitude: PenCurve
    azimuth: PenCurve
    rotation: PenCurve
    wheel: PenCurve
    #: A hover's height (with hover).
    distance: float
    buttons: List[int]
    #: Pixels a second along the path (default 600, slower on a watched pace).
    speed: float
    #: Instead of speed: the stroke's length in time.
    durationMs: int
    #: Samples a second (default 200).
    rate: int
    #: Keep still at the end before lifting (a tap: 60).
    holdMs: int
    #: Leave the pen hovering over the last point instead of out of range.
    stay: bool
    screenshot: bool
    screenshotDelayMs: int


class _PenResultBase(TypedDict):
    ok: bool
    #: Samples replayed.
    samples: int
    durationMs: int


class PenResult(_PenResultBase, total=False):
    #: Properties the stroke used that this system does not take (dropped).
    ignored: List[str]
    #: Properties the stroke used that arrive coarser here (PenCaps says how).
    reduced: List[str]
    screenshot: ScreenshotResult


class _TouchSampleBase(TypedDict):
    x: float
    y: float


class TouchSample(_TouchSampleBase, total=False):
    #: ms from the touch's start; left out, the previous sample's plus 1/120 s.
    t: float


class TouchContact(TypedDict, total=False):
    """One finger. It lands at the first point, follows the path and lifts at the end. Give path or samples."""

    #: [x, y] points, sub-pixel. One point is a finger that stays (a tap; holdMs for longer).
    path: List[List[float]]
    #: A curve through the points.
    smooth: bool
    samples: List[TouchSample]
    #: When the finger lands.
    startMs: int
    #: The finger's time along its path (default from speed).
    durationMs: int
    #: Still at the end before it lifts.
    holdMs: int


class _TouchRequestBase(TypedDict):
    sessionId: str


class TouchRequest(_TouchRequestBase, total=False):
    """A gesture around x and y, or contacts. Up to 10 fingers at once, 20 contacts, 4,000 samples, 30 seconds."""

    surface: Surface
    gesture: Literal['tap', 'double_tap', 'long_press', 'swipe', 'pinch', 'rotate']
    x: float
    y: float
    #: Fingers side by side for a tap, double tap, long press or swipe (default 1). A pinch and a rotation use two.
    fingers: int
    #: A swipe's distance across.
    dx: float
    #: A swipe's distance down (negative is up).
    dy: float
    #: A pinch's end spread over its start spread: above 1 zooms in.
    scale: float
    #: A rotation's turn, clockwise on the screen.
    degrees: float
    #: Distance between a pinch's or rotation's fingers at the start (default 200).
    spread: float
    #: Direction of the line through them (0 horizontal).
    angle: float
    contacts: List[TouchContact]
    #: Pixels a second a finger moves (default 1000, slower on a watched screen's pace).
    speed: float
    #: A built gesture's time (at least 250 ms when left out).
    durationMs: int
    #: Samples a second of a moving finger (default 120).
    rate: int
    #: A tap's touch (60), a long press's length (800), or a pause at a swipe's end.
    holdMs: int
    screenshot: bool
    screenshotDelayMs: int


class _TouchResultBase(TypedDict):
    ok: bool
    #: Fingers that landed.
    contacts: int
    #: Samples replayed.
    samples: int
    durationMs: int


class TouchResult(_TouchResultBase, total=False):
    screenshot: ScreenshotResult


class _TouchCapsBase(TypedDict):
    available: bool


class TouchCaps(_TouchCapsBase, total=False):
    #: Why there is no touch screen, when there is none.
    reason: str
    maxFingers: int
    #: Samples a second replayed on time.
    maxRate: int
    notes: List[str]


class _AudioCapsBase(TypedDict):
    available: bool


class AudioCaps(_AudioCapsBase, total=False):
    #: Why there is no sound, when there is none.
    reason: str
    #: The capsule keeps sound for from last now.
    listening: bool
    rates: List[int]
    notes: List[str]


class _AudioCaptureRequestBase(TypedDict):
    #: At most 16 at 48000 Hz and 17.4 at 44100 Hz (1.5 MB of sound).
    seconds: float


_AudioCaptureRequestKeys = TypedDict('_AudioCaptureRequestKeys', {'from': "Literal['next', 'last']"}, total=False)


class AudioCaptureRequest(_AudioCaptureRequestBase, _AudioCaptureRequestKeys, total=False):
    #: from last is kept at 16000 only.
    rate: int
    surface: Literal['desktop', 'android']


__AudioCaptureResultBaseKeys = TypedDict('__AudioCaptureResultBaseKeys', {'from': "Literal['next', 'last']"}, total=True)


class _AudioCaptureResultBase(__AudioCaptureResultBaseKeys):
    ok: bool
    format: Literal['wav']
    rate: int
    channels: int
    durationMs: int
    #: dBFS: 0 is full scale, -100 the floor.
    peakDb: float
    rmsDb: float
    #: The peak is under -50 dBFS.
    silent: bool


class AudioCaptureResult(_AudioCaptureResultBase, total=False):
    #: How long the capsule had kept sound (from last); a last capture is shorter than asked when it kept less.
    listeningMs: int
    #: The WAV file, base64.
    audio: str
    wav_bytes: bytes


class _AudioPlayRequestBase(TypedDict):
    #: The sound file, base64: WAV, MP3, Ogg, Opus, FLAC; at most 1.5 MB and 60 seconds.
    audio: str


class AudioPlayRequest(_AudioPlayRequestBase, total=False):
    #: false answers once the sound starts.
    wait: bool
    surface: Literal['desktop', 'android']


class AudioPlayResult(TypedDict):
    ok: bool
    durationMs: int
    waited: bool


class _PenCapsBase(TypedDict):
    available: bool


class PenCaps(_PenCapsBase, total=False):
    #: Why there is no pen, when there is none.
    reason: str
    #: position, pressure, tilt, rotation, wheel, hover, distance, eraser, buttons and timing, each full, reduced
    #: or none.
    properties: Dict[str, Literal['full', 'reduced', 'none']]
    pressureLevels: int
    tiltMaxDeg: float
    buttons: int
    #: Samples a second replayed on time.
    maxRate: int
    notes: List[str]


class _DragRequestBase(TypedDict):
    sessionId: str


class DragRequest(_DragRequestBase, total=False):
    """A drag from (x1, y1) to (x2, y2), or along a path: pressed at its first point, through every point, released
    at the last (curves, circles, signatures, any shape a hand draws). With a path, x1 to y2 may be left out."""

    surface: Surface
    x1: int
    y1: int
    x2: int
    y2: int
    #: The points of a stroke, [x, y] in screen pixels; at least 2 (3 when closed), at most 1000.
    path: List[List[int]]
    #: Draw a curve through the path's points instead of straight lines between them (sampled every few pixels).
    smooth: bool
    #: Return to the path's first point; with smooth, eight points on a circle make a round circle.
    closed: bool
    #: The pause between two points of a path; 8 by default (an app such as Paint needs about that to see every
    #: point), slower on a watched pace.
    stepMs: int
    button: MouseButton
    #: Glide the pointer to the target along a path in this long first (at most 2000). Left out, the screen's pace
    #: decides (none when fast).
    glideMs: int
    #: Capture a screenshot after the drag; returned on InputResult.screenshot.
    screenshot: bool
    #: Settle delay (ms) before that screenshot. Max 10000.
    screenshotDelayMs: int


class _TypeRequestBase(TypedDict):
    sessionId: str
    text: str


class TypeRequest(_TypeRequestBase, total=False):
    surface: Surface
    #: Wait this long between characters (at most 250). Left out, the screen's pace decides (none when fast).
    delayMs: int
    #: Capture a screenshot after typing; returned on InputResult.screenshot.
    screenshot: bool
    #: Settle delay (ms) before that screenshot. Max 10000.
    screenshotDelayMs: int


class _KeyRequestBase(TypedDict):
    sessionId: str
    keys: List[str]


class KeyRequest(_KeyRequestBase, total=False):
    surface: Surface
    #: Hold each key or chord down this long before releasing it (Linux and Windows desktops; the holds together at
    #: most 30000). Windows repeats no held key, so a held letter types once. The phone answers 409
    #: key_hold_unavailable.
    holdMs: int
    #: Capture a screenshot after the key press; returned on InputResult.screenshot.
    screenshot: bool
    #: Settle delay (ms) before that screenshot. Max 10000.
    screenshotDelayMs: int


class _RecordingBase(TypedDict):
    id: str
    sessionId: str
    #: video is the screen, graphical a console session, trace the run's actions as JSON lines.
    kind: Literal['video', 'graphical', 'trace', 'exec']
    startedAt: str
    bytes: int


class Recording(_RecordingBase, total=False):
    teamId: str
    endedAt: str
    #: run for a run's own recording, standard for a lesson's video and older recordings.
    retentionTier: str
    #: When the recording is deleted. Absent means it is kept until you delete it.
    expiresAt: str


class RunResultChecks(TypedDict, total=False):
    total: int
    passed: int
    failed: int
    verdict: Literal['passed', 'failed', 'none']


class RunResultSteps(TypedDict, total=False):
    at: str
    action: str
    detail: Dict[str, Any]


class RunRecording(Recording, total=False):
    path: str


class RunResultRecording(TypedDict, total=False):
    """The screen capture running now."""

    startedAt: str
    owner: Literal['launch', 'person', 'lesson']


class _RunResultBase(TypedDict):
    sessionId: str
    resultUrl: str
    status: str
    #: The capsule still runs.
    active: bool
    checks: RunResultChecks
    #: The action trace, oldest first: every interaction with its non-sensitive detail (never typed text, clipboard
    #: contents or file bytes). A `capsule_actions` line closes each run_actions call with its outcome and each
    #: step's check.
    steps: List[RunResultSteps]
    stepsFrom: Literal['live', 'stored', 'none']
    #: Newest first; `path` streams the recording.
    recordings: List[RunRecording]


class RunResult(_RunResultBase, total=False):
    templateId: str
    size: str
    createdAt: str
    endedAt: str
    #: The launch records its screen.
    recorded: bool
    #: Only the last 2000 steps are shown.
    truncated: bool
    #: The screen capture running now.
    recording: RunResultRecording
    #: The skill runs on this capsule (their steps are on `GET /runs/{runId}`).
    runs: List[Run]
    #: The launch takes a receipt of what the run changes; `GET /sessions/{sessionId}/changes` reads it.
    receipt: bool
    changes: RunChanges
    undo: RunUndo
    totals: RunTotals


class _RunTotalsBase(TypedDict):
    #: How long the capsule ran: from its launch to its end, or to now while it runs.
    durationMs: int
    #: Every step done on the computer: commands, files, settings, screen, pen, touch and browser verbs,
    #: screenshots and element reads (each step of a run_actions call is one). Who has the screen, narration,
    #: receipts and undo are not actions.
    actions: int
    #: The times a person took the screen: the owner or a live link taking it, or the AI handing it over. A person
    #: who already has the screen and takes it again is counted once.
    takeovers: int


class RunTotals(_RunTotalsBase, total=False):
    """The whole run counted (FEAT-98), beside the trace: the trace keeps the last 2,000 steps, these count every
    one. Live while the capsule runs; kept as the closing `capsule_totals` line of the stored trace when it
    ends."""

    firstActionAt: str
    lastActionAt: str
    #: The counts may miss steps: the service restarted during the run, or the run ended before totals were kept
    #: and its trace was cut.
    partial: bool


class RunChangesCounts(TypedDict, total=False):
    """How many lines each list had before it was cut to 200."""

    files: int
    settings: int
    packages: int


class _RunChangesBase(TypedDict):
    #: When the starting note was taken (the computer's clock).
    since: str
    #: When the receipt was read.
    at: str
    final: bool
    #: Files and folders outside the settings.
    files: List[RunFileChange]
    #: System settings (`/etc`) and applications' settings (dot files and folders in a home folder).
    settings: List[RunFileChange]
    packages: List[RunPackageChange]
    #: How many lines each list had before it was cut to 200.
    counts: RunChangesCounts


class RunChanges(_RunChangesBase, total=False):
    """A run's receipt. `final` is the receipt kept as the capsule ended; a live one can still change."""

    #: A list holds fewer lines than `counts`.
    truncated: bool


class _RunFileChangeBase(TypedDict):
    path: str
    #: For a folder line
    change: Literal['added', 'changed', 'removed']


class RunFileChange(_RunFileChangeBase, total=False):
    #: How many files changed in a folder line; absent for one file.
    files: int


class _RunPackageChangeBase(TypedDict):
    name: str
    kind: Literal['apt', 'python', 'npm']
    change: Literal['added', 'removed', 'upgraded']


_RunPackageChangeKeys = TypedDict('_RunPackageChangeKeys', {'from': 'str'}, total=False)


class RunPackageChange(_RunPackageChangeBase, _RunPackageChangeKeys, total=False):
    version: str


class _RunUndoBase(TypedDict):
    #: `POST /sessions/{sessionId}/undo` would put the computer back now.
    available: bool


class RunUndo(_RunUndoBase, total=False):
    #: Why not.
    why: str
    #: The capsule that replaced this one when it was undone.
    to: str
    #: The capsule this one undid.
    of: str


class Webhook(TypedDict, total=False):
    id: str
    url: str
    #: The event types it gets; empty means every event
    events: List[str]
    description: str
    createdAt: str
    #: The signing secret (whsec_...). Only in the answer to a create or a rotation.
    secret: str
    #: After a rotation
    previousSecretValidUntil: str


class _TypeSecretRequestBase(TypedDict):
    #: The secret's name in the team.
    name: str


class TypeSecretRequest(_TypeSecretRequestBase, total=False):
    #: A screenshot after typing; the field shows dots for a password.
    screenshot: bool
    screenshotDelayMs: int
    #: Only the desktop.
    surface: Literal['desktop']


class TypeSecretResult(TypedDict, total=False):
    ok: bool
    name: str
    kind: Literal['password', 'totp']
    screenshot: ScreenshotResult


class Secret(TypedDict, total=False):
    """A team secret, as the team reads it. It never has a value."""

    id: str
    name: str
    kind: Literal['password', 'totp']
    allowedDomains: List[str]
    #: Whose capsules may type it: the team's owners and admins, or every member.
    useBy: Literal['admins', 'members']
    createdAt: str
    updatedAt: str
    #: When it was last typed into a capsule.
    lastUsedAt: str
    useCount: int


class _SecretRequestBase(TypedDict):
    name: str
    kind: Literal['password', 'totp']
    #: The password, or the TOTP seed (base32 or an otpauth://totp link). Never answered.
    value: str
    #: Exact hosts (`github.com`), `http://` for plain http; no wildcards.
    allowedDomains: List[str]


class SecretRequest(_SecretRequestBase, total=False):
    #: Whose capsules may type it. Typing it lets that person read it in their own capsule.
    useBy: Literal['admins', 'members']


class SecretUpdate(TypedDict, total=False):
    value: str
    allowedDomains: List[str]
    useBy: Literal['admins', 'members']


class _WebhookRequestBase(TypedDict):
    #: An https URL on a public host.
    url: str


class WebhookRequest(_WebhookRequestBase, total=False):
    #: Left out or empty, every event.
    events: List[Literal['capsule.handoff', 'capsule.handback', 'capsule.ask', 'capsule.ask.answered']]
    description: str


class WebhookDelivery(TypedDict, total=False):
    #: The webhook-id header
    id: str
    type: str
    status: Literal['pending', 'delivered', 'failed']
    attempts: int
    nextAttemptAt: str
    lastStatusCode: int
    lastError: str
    lastAttemptAt: str
    deliveredAt: str
    createdAt: str


class WebhookEvent(TypedDict, total=False):
    """The body of a delivery. `data` by type: `capsule.handoff` sessionId, note, link, linkExpiresAt (a 30 minute
    control link); `capsule.handback` sessionId, by (owner or link), note; `capsule.ask` sessionId, askId,
    question, options, expiresAt, link (the one-tap answer page); `capsule.ask.answered` sessionId, askId,
    question, answer, answeredBy, answeredAt; `webhook.test` webhookId, message. A link opens a screen or
    answers a question without a sign-in: treat the body as a secret."""

    type: Literal['capsule.handoff', 'capsule.handback', 'capsule.ask', 'capsule.ask.answered', 'webhook.test']
    timestamp: str
    data: Dict[str, Any]


class TeamRecording(TypedDict, total=False):
    #: The team's own choice; null follows the platform's default.
    recordRuns: Union[bool, None]


class TeamRunLimits(TypedDict, total=False):
    #: The most one run's tokens may cost on the Capsulate model (1 credit is 1 US cent).
    perRunCredits: Union[int, None]
    #: The most the team's runs on the Capsulate model may cost in a UTC day, together.
    perDayCredits: Union[int, None]
    #: One task's minutes of work, on any model.
    perRunMinutes: Union[int, None]
    #: What the team's runs on the Capsulate model reserved or spent today (UTC). A running run counts the most it
    #: may spend until it ends.
    todayCredits: float


class _UndoResultBase(TypedDict):
    #: The capsule that was undone; it is destroyed in the background.
    undone: str
    #: The fresh capsule that replaces it.
    sessionId: str
    resultUrl: str
    #: The fresh capsule's launch answer, as `POST /sessions` gives it (credentials included).
    capsule: Dict[str, Any]


class UndoResult(_UndoResultBase, total=False):
    #: The names of the variables the fresh copy did not get: ones set after the launch, and the launch's own after
    #: a restart of the platform, since their values are kept in memory only. Left out when the copy got every one.
    variablesLeftOut: List[str]


class RecordingList(TypedDict):
    recordings: List[Recording]


class _RecordingStatusBase(TypedDict):
    recording: bool


class RecordingStatus(_RecordingStatusBase, total=False):
    startedAt: str
    #: The frame rate the capture runs at.
    fps: int


class NothingCaptured(TypedDict, total=False):
    """Returned by stop when no frames were captured."""

    recording: bool
    captured: bool


class SnapshotCreateRequest(TypedDict, total=False):
    name: str


class _SnapshotBase(TypedDict):
    id: str


class Snapshot(_SnapshotBase, total=False):
    sessionId: str
    teamId: str
    name: str
    #: What the snapshot holds on disk, its copy-on-write delta from the capsule's image (what is billed).
    bytes: int
    golden: str
    version: str
    region: str
    nodeId: str
    createdAt: str


class SnapshotList(TypedDict):
    snapshots: List[Snapshot]


class _CreateVolumeRequestBase(TypedDict):
    name: str
    #: Size in gibibytes.
    sizeGb: int


class CreateVolumeRequest(_CreateVolumeRequestBase, total=False):
    #: Optional with an API key, which is bound to one team.
    teamId: str
    region: str


class _VolumeBase(TypedDict):
    id: str
    name: str
    sizeGb: int


class Volume(_VolumeBase, total=False):
    teamId: str
    #: Where the volume lives, "local" (node-local) or "storage" (network fabric).
    home: Literal['local', 'storage']
    status: str
    #: The capsule id this volume is attached to, or null.
    attachedTo: Union[str, None]
    region: str
    nodeId: str
    createdAt: str


class VolumeList(TypedDict):
    volumes: List[Volume]


class AttachVolumeRequest(TypedDict, total=False):
    #: Where to mount inside the capsule.
    mountPath: str
    readOnly: bool


class VolumeAttachResult(TypedDict, total=False):
    volume: Volume
    #: The guest block device, e.g. /dev/vdb.
    device: str
    mountPath: str


class _PortForwardBase(TypedDict):
    publicPort: int
    privatePort: int


class PortForward(_PortForwardBase, total=False):
    name: str


class _PortForwardRequestBase(TypedDict):
    privatePort: int


class PortForwardRequest(_PortForwardRequestBase, total=False):
    name: str


class GuestInvite(TypedDict):
    email: str
    permission: Permission


class ShareRequest(TypedDict):
    guests: List[GuestInvite]


class GuestInviteResult(TypedDict):
    email: str
    shareId: str
    passkey: str
    expiresAt: str


class _GuestBase(TypedDict):
    id: str
    sessionId: str
    guestEmail: str
    permission: Permission
    status: str


class Guest(_GuestBase, total=False):
    createdAt: str
    expiresAt: str


class GuestPermissionRequest(TypedDict):
    permission: Permission


class _CatalogArtifactBase(TypedDict):
    id: str


class CatalogArtifact(_CatalogArtifactBase, total=False):
    kind: str
    bucket: str
    status: str
    versions: List[Dict[str, Any]]


class _BundleBase(TypedDict):
    id: str


class Bundle(_BundleBase, total=False):
    displayName: str
    description: str
    software: List[str]
    category: str
    icon: str
    availability: Literal['instant', 'on_demand', 'unavailable']


class _TemplateBase(TypedDict):
    id: str


class Template(_TemplateBase, total=False):
    #: The capsule it was saved from. Delete the template with DELETE /sessions/{sessionId}/snapshots/{id}, also
    #: after that capsule is gone; not while a capsule restored from it still runs.
    sessionId: str
    teamId: str
    name: str
    #: The template's stored layer (what is billed).
    bytes: int
    home: str
    createdAt: str


class PlanRate(TypedDict):
    sizeCode: str
    creditsPerMinute: float


class MeterRate(TypedDict):
    meter: str
    unit: str
    creditsPerUnit: float


class _PricingResponseBase(TypedDict):
    schemaVersion: int
    plans: List[PlanRate]


class PricingResponse(_PricingResponseBase, total=False):
    #: Per-meter rates (the `meters` table in the dashboard).
    meterRates: List[MeterRate]


class RegionAvailability(TypedDict, total=False):
    code: str
    name: str
    countryCode: str
    status: Literal['available', 'coming_soon', 'unavailable']
    #: Capacity load, 0-100%.
    realtimeLoad: float


class PlanAvailability(TypedDict, total=False):
    id: str
    sizeCode: str
    name: str
    vCpus: int
    ramGb: float
    diskGb: int
    creditsPerMinute: float
    iconName: str
    sortOrder: int
    status: Literal['available', 'no_capacity', 'unavailable']


class AvailabilityResponse(TypedDict):
    regions: List[RegionAvailability]
    plans: List[PlanAvailability]


class _CreateDemoRequestBase(TypedDict):
    #: Display name for the demo link.
    name: str


class CreateDemoRequest(_CreateDemoRequestBase, total=False):
    #: Golden-image / template id each visitor capsule boots from. Required unless `snapshotId` is given; with a
    #: snapshot the link takes the snapshot's own image, whatever this field says.
    templateId: str
    #: One of your team's saved templates (`GET /teams/{teamId}/templates`, `cap templates`): each visitor capsule
    #: restores a copy of it, your app already installed, instead of a bare image. A snapshot that is not your
    #: team's, or is being deleted, is a 400 when the link is made.
    snapshotId: str
    #: Resource size code, e.g. "2c4g". Defaults to "1c2g", a size every plan launches.
    size: str
    #: Region code from the template's availability (hel1 Helsinki, fsn1 Falkenstein) or an ISO-3166 alpha-2
    #: country code (FI, DE). Omit it, or send auto, for automatic placement. An unknown region is a 400.
    region: str
    #: Whether visitors can drive the capsule or only watch.
    permission: Literal['interactive', 'read-only']
    #: Minutes each visitor capsule lives before it ends, whether or not the visitor's screen ever connects
    #: (default 30; 0 means the team's own capsule lifetime). Closing the visitor's screen ends it sooner.
    ttlMinutes: int
    #: Max simultaneous visitor capsules from this link.
    maxConcurrent: int
    #: Require visitors to enter an email before launching.
    requireEmail: bool
    #: Record each visitor session.
    record: bool
    #: Desktop templates only: an http or https address the capsule's browser opens, full screen, when a visitor
    #: starts the demo, for example `http://localhost:8080` for an app the snapshot starts on boot. Empty or absent
    #: leaves the desktop as it boots. A headless template, or another scheme, is a 400.
    startUrl: str
    startRun: DemoStartRun


class DemoLink(TypedDict, total=False):
    id: str
    teamId: str
    name: str
    templateId: str
    size: str
    region: str
    permission: Literal['interactive', 'read-only']
    ttlMinutes: int
    maxConcurrent: int
    requireEmail: bool
    record: bool
    active: bool
    #: Number of times the link has been launched.
    launchCount: int
    #: The saved template each visitor capsule restores (empty when the link boots its template as is).
    snapshotId: str
    #: The page the visitor's capsule browser opens on start (desktops; absent when none).
    startUrl: str
    startRun: DemoStartRun
    createdAt: str


class DemoSession(TypedDict, total=False):
    id: str
    demoLinkId: str
    #: The launched capsule's id.
    sessionId: str
    visitorEmail: str
    recordingId: str
    status: Literal['active', 'ended']
    durationSeconds: int
    startedAt: str
    endedAt: str
    #: The run the link's `startRun` began on this visitor's capsule (absent when none).
    runId: str


class _DemoStartRunBase(TypedDict):
    #: The skill's name or `skl_` id.
    skill: str


class DemoStartRun(_DemoStartRunBase, total=False):
    """A run of one of the team's saved skills, started on each visitor's capsule as soon as it exists, as the
    link's owner. The visitor reads its progress at `GET /public/demo-sessions/{demoSessionId}/run`: the lines
    its `say` steps said and the names of the checks it passed, never a step's own result. A run that waits (a
    question, or a step that failed) is cancelled, since nobody is there to answer it. Send `{}` or `null` to
    clear it. The skill must be the team's: a name it does not have is a 400."""

    #: The procedure to run (default `main`).
    procedure: str
    #: The procedure's inputs, at most 8 KB as JSON.
    inputs: Dict[str, Any]
    #: Destroy the visitor's capsule a few seconds after the run ends, so a visit costs only the run's seconds.
    #: Absent or false leaves the capsule to the visitor until the link's `ttlMinutes`.
    endCapsule: bool


class DemoRunViewLines(TypedDict, total=False):
    #: A line a `say` step said (at most 300 characters).
    text: str
    state: Literal['doing', 'done', 'checked', 'failed']
    #: The names of the checks that passed in this part.
    checks: List[str]


class DemoRunView(TypedDict, total=False):
    """A visitor's view of the run a demo link started. Nothing of a step but what the run said."""

    #: A run that waited or was cancelled reads as failed.
    status: Literal['running', 'succeeded', 'failed']
    lines: List[DemoRunViewLines]
    #: Steps run so far; send it back as `seen` to wait for the next one.
    done: int
    workMs: int
    startedAt: str
    finishedAt: str


class DemoLaunchRequest(TypedDict, total=False):
    #: Visitor email (required only when the demo link sets requireEmail).
    email: str
    #: The human check's token, needed by the links of the try-it box on capsulate.dev.
    turnstileToken: str


class DemoLaunchResult(TypedDict, total=False):
    #: The visit's id; the demo page connects the visitor's screen with it.
    demoSessionId: str
    #: The launched capsule's id.
    sessionId: str
    status: str
    #: When the capsule ends (the link's `ttlMinutes`, or the owner team's limit when sooner).
    expiresAt: str
    permission: Literal['interactive', 'read-only']
    kind: Literal['desktop', 'headless']
    name: str
    #: The page the capsule's browser is opening, full screen (desktop links with a `startUrl`).
    startUrl: str
    #: The run the link's `startRun` began (absent when the link has none).
    runId: str


class _TeamSummaryBase(TypedDict):
    id: str


class TeamSummary(_TeamSummaryBase, total=False):
    name: str
    role: str


class _TeamMemberBase(TypedDict):
    id: str


class TeamMember(_TeamMemberBase, total=False):
    email: str
    role: str


class BillingBalancePlanGift(TypedDict):
    """A plan an invite gave the team for free (for example a Pro month), present only while it lasts. When it ends
    the team goes back to its own limits, and the credits that came with the invite expire with it."""

    plan: str
    name: str
    until: str
    maxConcurrent: int
    maxHours: int
    maxPersistent: int


class BillingBalancePlanGrant(TypedDict):
    """A plan Capsulate granted the team with no payment, present only while it is the plan in force. Its limits
    apply and its monthly credits come every 30 days, as with a paid month; nothing is charged. When it ends the
    team goes back to its own limits."""

    plan: str
    name: str
    maxConcurrent: int
    maxHours: int
    maxPersistent: int
    monthlyCredits: int
    #: When the grant ends; null when it has no end date.
    endsAt: Union[str, None]
    #: When the next monthly credits come; null when the grant ends first.
    nextCreditsAt: Union[str, None]


class _BillingBalanceBase(TypedDict):
    #: Negative while the team owes credits after a refund or a disputed payment.
    totalCredits: float


class BillingBalance(_BillingBalanceBase, total=False):
    #: True while the team is on hold after a disputed payment. Capsules cannot start or resume.
    frozen: bool
    #: At or below this balance the team is low on credits, and its owners and admins get an email. 0 when there is
    #: no line.
    lowBalanceAt: int
    #: The line the team set itself, in credits. Null while it uses the default line; 0 when it turned the low-
    #: balance email off.
    lowBalanceCredits: Union[int, None]
    #: The default line's share of what the team's current packs and grants started with, in percent.
    lowBalancePercent: int
    #: Present only while the team has no credits and its account's free credits wait, on `pending` for the email
    #: confirmation (open the link sent at sign-up) or on `held` for a quick review, because another account on the
    #: same company email domain received them in the last 30 days.
    welcomeState: Literal['pending', 'held']
    #: A plan an invite gave the team for free (for example a Pro month), present only while it lasts. When it ends
    #: the team goes back to its own limits, and the credits that came with the invite expire with it.
    planGift: Union[BillingBalancePlanGift, None]
    #: A plan Capsulate granted the team with no payment, present only while it is the plan in force. Its limits
    #: apply and its monthly credits come every 30 days, as with a paid month; nothing is charged. When it ends the
    #: team goes back to its own limits.
    planGrant: Union[BillingBalancePlanGrant, None]


class SessionUsage(TypedDict):
    sessionId: str
    #: Credits consumed, keyed by meter (for example capsule.walltime, interaction.exec).
    credits: Dict[str, float]
    totalCredits: float
    #: False while usage metered asynchronously may still be settling.
    settled: bool


class _DestroyResultBase(TypedDict):
    message: str
    sessionId: str
    #: False while usage metered asynchronously may still be settling.
    settled: bool


class DestroyResult(_DestroyResultBase, total=False):
    #: The capsule's total credit cost at teardown. Absent if the final settle failed; the usage endpoint still has
    #: it.
    finalCredits: float
    #: The capsule's result page, with its steps, checks and recording.
    resultUrl: str


class _LaunchErrorBase(TypedDict):
    #: A human-readable message.
    error: str
    code: Literal['no_capacity', 'no_ports', 'agent_unavailable', 'agent_error', 'insufficient_credits', 'team_on_hold', 'policy_denied', 'forbidden', 'not_found', 'bad_request', 'dependency_unavailable', 'unavailable', 'internal']
    retryable: bool


class LaunchError(_LaunchErrorBase, total=False):
    """The structured body of a failed `POST /sessions`. `code` is stable and safe to branch on; `retryable` says
    whether the same request can succeed later, and the `Retry-After` header (seconds) is set when it can."""

    #: A short, human hint on what to do next.
    suggestion: str


class _ApiKeyBase(TypedDict):
    id: str
    teamId: str
    name: str
    #: The non-secret key prefix (for display/identification).
    prefix: str
    scopes: List[str]
    createdAt: str


class ApiKey(_ApiKeyBase, total=False):
    spendCapCredits: Union[float, None]
    spendAlertThreshold: Union[float, None]
    spendUsedCredits: float
    lastUsedAt: Union[str, None]
    expiresAt: Union[str, None]
    revokedAt: Union[str, None]


class _CreateApiKeyRequestBase(TypedDict):
    name: str
    scopes: List[str]


class CreateApiKeyRequest(_CreateApiKeyRequestBase, total=False):
    spendCapCredits: float
    spendAlertThreshold: float


class CreatedApiKey(TypedDict):
    apiKey: ApiKey
    #: The plaintext key (cap_live_…), returned exactly once on creation.
    key: str


class _SkillAppBase(TypedDict):
    name: str


class SkillApp(_SkillAppBase, total=False):
    version: str
    os: Literal['linux', 'windows']


class SkillStats(TypedDict, total=False):
    """What the skill's runs have done. replayedSteps ran as stored, without the AI; askedSteps were decided by the
    AI."""

    runs: int
    succeeded: int
    failed: int
    avgMs: int
    replayedSteps: int
    askedSteps: int
    lastRunAt: str
    lastRunStatus: str


class _SkillBase(TypedDict):
    skillId: str
    teamId: str
    #: Agent Skills rules, 1 to 64 lowercase letters, digits and single hyphens.
    name: str
    #: What the skill does and when to use it (at most 1024 characters).
    description: str
    #: tool, operating an application (replayable); way, how an expert works (rules and examples the AI follows).
    kind: Literal['tool', 'way']
    status: Literal['active', 'archived']
    latestVersion: int


class Skill(_SkillBase, total=False):
    """A skill in a team's library. currentVersion is the version that runs (absent while none is current)."""

    apps: List[SkillApp]
    currentVersion: int
    stats: SkillStats
    #: The current version is rehearsed every week in a fresh capsule, to notice when the software changes.
    rehearseWeekly: bool
    #: Who turned the weekly rehearsal on; it launches its capsules as them.
    rehearseBy: str
    createdAt: str
    updatedAt: str


class SkillList(TypedDict):
    skills: List[Skill]


class _SkillParamBase(TypedDict):
    type: Literal['string', 'number', 'integer', 'boolean', 'point', 'points', 'object', 'array', 'any']


class SkillParam(_SkillParamBase, total=False):
    description: str
    required: bool
    default: Any
    enum: List[Any]
    #: A regular expression a string must match.
    pattern: str


class _SkillStepBase(TypedDict):
    do: str


class SkillStep(_SkillStepBase, total=False):
    """A run step ({do: verb, ...that verb's fields}, every verb of POST /sessions/{id}/actions) with {{name}}
    placeholders (a placeholder that is the whole value keeps its JSON type; a number or true/false in a text
    field is used as its text), plus `frame` (the coordinates are in that frame's units) and `save` ({variable:
    result field}). Steps only skills and runs have: use {procedure, skill?, args?} calls a procedure; ask
    {question, gives?, options?, context?} is a decision for the AI; check asserts one of element, window, exec,
    file or pixel; pixel {x, y} reads a colour; menus lists a window's menus."""

    frame: str
    save: Dict[str, str]


class _SkillProcedureBase(TypedDict):
    steps: List[SkillStep]


class SkillProcedure(_SkillProcedureBase, total=False):
    description: str
    params: Dict[str, SkillParam]


class _FrameBase(TypedDict):
    origin: List[float]
    scale: float


class Frame(_FrameBase, total=False):
    """Maps a frame's own coordinates to the screen, screen = origin + scale * (x, y); clamp (in frame coordinates)
    keeps every point of a stroke inside."""

    clamp: List[List[float]]


class SkillSpecEnvironmentFingerprint(TypedDict, total=False):
    exec: List[str]
    contains: str


class SkillSpecEnvironment(TypedDict, total=False):
    """What the skill runs on. snapshotId (a saved template with the software installed) is preferred over image."""

    os: Literal['linux', 'windows']
    image: str
    snapshotId: str
    size: str
    #: A procedure run after a launch.
    setup: str
    fingerprint: List[SkillSpecEnvironmentFingerprint]


class _SkillSpecChecksBase(TypedDict):
    name: str
    steps: List[SkillStep]


class SkillSpecChecks(_SkillSpecChecksBase, total=False):
    description: str


class _SkillSpecTrapsBase(TypedDict):
    title: str


class SkillSpecTraps(_SkillSpecTrapsBase, total=False):
    detail: str
    fix: str


class SkillSpec(TypedDict, total=False):
    """capsulate/skill.json, the part of a skill only Capsulate runs."""

    schema: int
    kind: Literal['tool', 'way']
    apps: List[SkillApp]
    #: What the skill runs on. snapshotId (a saved template with the software installed) is preferred over image.
    environment: SkillSpecEnvironment
    frames: Dict[str, Frame]
    inputs: Dict[str, SkillParam]
    #: Named procedures; main is what running the skill runs.
    procedures: Dict[str, SkillProcedure]
    checks: List[SkillSpecChecks]
    traps: List[SkillSpecTraps]


class SkillFile(TypedDict, total=False):
    path: str
    size: int
    sha256: str
    contentType: str


class SkillRehearsal(TypedDict, total=False):
    runId: str
    status: Literal['running', 'passed', 'failed']
    fingerprint: List[SkillCheckResult]
    checks: List[SkillCheckResult]
    error: str
    at: str
    ms: int


class _LessonStartRequestBase(TypedDict):
    title: str
    sessionId: str


class LessonStartRequest(_LessonStartRequestBase, total=False):
    teamId: str
    goal: str
    mode: Literal['human', 'ai']
    #: A skill this lesson teaches or improves (name or skl_ id).
    skillId: str
    #: Record a video of the screen too (Linux desktops): one recording for each stretch, since a pause stops it;
    #: listed in artifacts.recordings.
    video: bool
    #: The teacher's voice is recorded (POST /lessons/{lessonId}/audio; the console records the microphone) and
    #: turned into text on Capsulate's own servers. Off when the server has no lesson-worker (a note says so).
    voice: bool
    #: With voice: the language the teacher speaks, as a code (fa, en, de, ...), so the voice is turned into text
    #: in it. auto (or none) lets the speech model guess from the first seconds, which can go wrong (a Persian
    #: lesson came back as Swedish). Case and spaces are ignored; another value is refused with 400.
    voiceLanguage: Literal['auto', 'af', 'am', 'ar', 'as', 'az', 'ba', 'be', 'bg', 'bn', 'bo', 'br', 'bs', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'en', 'es', 'et', 'eu', 'fa', 'fi', 'fo', 'fr', 'gl', 'gu', 'ha', 'haw', 'he', 'hi', 'hr', 'ht', 'hu', 'hy', 'id', 'is', 'it', 'ja', 'jw', 'ka', 'kk', 'km', 'kn', 'ko', 'la', 'lb', 'ln', 'lo', 'lt', 'lv', 'mg', 'mi', 'mk', 'ml', 'mn', 'mr', 'ms', 'mt', 'my', 'ne', 'nl', 'nn', 'False', 'oc', 'pa', 'pl', 'ps', 'pt', 'ro', 'ru', 'sa', 'sd', 'si', 'sk', 'sl', 'sn', 'so', 'sq', 'sr', 'su', 'sv', 'sw', 'ta', 'te', 'tg', 'th', 'tk', 'tl', 'tr', 'tt', 'uk', 'ur', 'uz', 'vi', 'yi', 'yo', 'zh']
    noKeyframes: bool


class LessonOptions(TypedDict, total=False):
    keyframes: bool
    video: bool
    voice: bool
    #: The language the voice is turned into text in (a voiceLanguage code). Absent: the speech model guessed it.
    voiceLanguage: str


class LessonArtifactsAudio(TypedDict, total=False):
    part: int
    start: int
    chunks: int
    last: bool
    done: bool
    error: str


class LessonArtifacts(TypedDict, total=False):
    frames: int
    envDiff: LessonEnvDiff
    draftSkill: str
    draftVersion: int
    #: What captured a person's input: xrecord (Linux), llhook (Windows), none (the capsule could not).
    recorder: Literal['xrecord', 'llhook', 'none']
    #: Some of the voice became text.
    transcript: bool
    audioChunks: int
    #: The voice's parts.
    audio: List[LessonArtifactsAudio]
    #: The screen videos (Linux, when the lesson asked for video): one recording for each stretch it recorded,
    #: since a pause stops the video. GET /sessions/{sessionId}/recordings/{recordingId} plays one.
    recordings: List[str]


class _LessonBase(TypedDict):
    lessonId: str
    teamId: str
    title: str
    mode: Literal['human', 'ai']
    sessionId: str
    status: Literal['recording', 'paused', 'processing', 'ready', 'failed', 'discarded']
    eventCount: int
    startedAt: str


class Lesson(_LessonBase, total=False):
    goal: str
    os: str
    skillId: str
    options: LessonOptions
    artifacts: LessonArtifacts
    finishedAt: str
    pausedMs: int
    #: The lesson clock when it was read, pauses left out (a recording or paused lesson).
    elapsedMs: int


class LessonEnvDiff(TypedDict, total=False):
    """What changed on the capsule during the lesson."""

    packages: List[str]
    files: List[str]
    apps: List[str]


class LessonEvent(TypedDict, total=False):
    seq: int
    #: ms after the lesson started, pauses left out.
    t: int
    actor: Literal['human', 'ai', 'system']
    type: str
    data: Dict[str, Any]


class DigestStep(TypedDict, total=False):
    n: int
    t: int
    actor: str
    type: str
    window: str
    says: str
    element: Dict[str, Any]
    text: str
    masked: bool
    frame: int
    #: The action as a procedure step: an AI step as it ran; a person's from what the recorder saw (click_element
    #: by role and name where it saw an element, else the place on the screen; a secret typed becomes an ask).
    step: SkillStep
    ok: bool


class LessonDigest(TypedDict, total=False):
    lesson: Lesson
    steps: List[DigestStep]
    omitted: int
    notes: List[DigestStep]
    windows: List[str]
    envDiff: LessonEnvDiff
    frames: List[int]
    durationMs: int
    guide: str


class _InboxItemBase(TypedDict):
    kind: Literal['run_needs_input', 'run_needs_help', 'version_proposed', 'lesson_ready', 'rehearsal_failed', 'fingerprint_drift']
    id: str
    teamId: str
    title: str
    at: str


class InboxItem(_InboxItemBase, total=False):
    skillId: str
    skillName: str
    version: int
    runId: str
    lessonId: str
    detail: str


class RunRequest(TypedDict, total=False):
    teamId: str
    #: The capsule to run on (or launch).
    sessionId: str
    #: The skill to run. With a task, its procedure prepares the capsule first (for example opens the file the task
    #: is about), then the model starts in the same run.
    skill: str
    #: Default the current version.
    version: int
    #: The procedure to run when steps are left out (default main).
    procedure: str
    #: The procedure's params, or the skill's inputs for a procedure that declares none.
    inputs: Dict[str, Any]
    steps: List[SkillStep]
    frames: Dict[str, Frame]
    #: Start the skill's environment for the run.
    launch: bool
    #: With launch or capsule, keep the capsule after the run.
    keep: bool
    label: str
    #: A job in plain words for model to do, instead of steps. The model's short notes between its actions become
    #: say steps of the run.
    task: str
    model: RunModel
    #: For a task without sessionId, launch a capsule for it (the body `POST /sessions` takes, without teamId).
    #: Destroyed after the run unless keep.
    capsule: Dict[str, Any]
    limits: RunLimits


class _RunModelBase(TypedDict):
    #: capsulate is paid in credits; anthropic and openai are the team's own key.
    provider: Literal['capsulate', 'anthropic', 'openai']


class RunModel(_RunModelBase, total=False):
    """Who runs a task's model. The key is named, never sent."""

    #: A model id; left out, the default for the provider (claude-opus-5-6, or gpt-6.2-sol for openai).
    name: str
    #: The name of the team's model key (provider anthropic or openai).
    key: str
    #: Claude Code does the task inside a Linux capsule with the team's Anthropic key, instead of the Capsulate
    #: agent.
    agent: Literal['claude-code']


class RunLimits(TypedDict, total=False):
    maxMinutes: int
    #: For a task, its model's actions.
    maxSteps: int
    #: The most a task's tokens may cost on the Capsulate model.
    maxCredits: int


class RunUsage(TypedDict, total=False):
    """What a task's model used. tokenCredits is charged only on the Capsulate model; the capsule's time is billed
    as always."""

    modelCalls: int
    inputTokens: int
    outputTokens: int
    cacheReadTokens: int
    cacheWriteTokens: int
    tokenCredits: int
    #: The most this run's tokens may cost on the Capsulate model, fixed as it starts (the server's ceiling,
    #: lowered by the team's limits, the run's own maxCredits and the balance).
    ceilingCredits: int
    #: This run's minutes of work, under the server's, the team's and the run's own limit.
    maxMinutes: int


class RunModelOptionsCapsulate(TypedDict, total=False):
    available: bool
    #: Why the Capsulate model is not open to the team now.
    reason: str
    models: List[str]
    #: Charged over the model's list price per token.
    marginPercent: int
    #: The most one run's tokens may cost.
    ceilingCredits: int
    #: The team's next task on the Capsulate model is the account's one free run.
    freeRun: bool
    minutes: int
    steps: int


class RunModelOptions(TypedDict, total=False):
    #: Tasks are switched on on this server.
    on: bool
    capsulate: RunModelOptionsCapsulate
    #: A task's minutes of work on any model, under the team's own limit; a run may ask for less.
    maxMinutes: int


class RunStepRecord(TypedDict, total=False):
    seq: int
    where: str
    i: int
    do: str
    kind: Literal['replayed', 'model', 'asked', 'checked', 'fixed', 'skipped', 'failed']
    ok: bool
    error: str
    ms: int
    result: Any
    at: str


class RunWaiting(TypedDict, total=False):
    reason: Literal['ask', 'step_failed', 'check_failed', 'human_in_control', 'interrupted']
    question: str
    gives: List[str]
    options: List[str]
    context: Literal['screenshot', 'ui_tree', 'none']
    where: str
    step: SkillStep
    error: str
    since: str


class RunOutcome(TypedDict, total=False):
    variables: Dict[str, Any]
    #: The version the steps given during the run proposed.
    proposedVersion: int


class _RunBase(TypedDict):
    runId: str
    teamId: str
    kind: Literal['run', 'rehearsal']
    status: Literal['queued', 'running', 'needs_input', 'needs_help', 'succeeded', 'failed', 'cancelled']
    #: Steps executed so far.
    done: int
    createdAt: str


class Run(_RunBase, total=False):
    skillId: str
    skillName: str
    version: int
    procedure: str
    sessionId: str
    launched: bool
    keep: bool
    inputs: Dict[str, Any]
    startedBy: str
    label: str
    task: str
    model: RunModel
    usage: RunUsage
    #: A task's last words (at most 2 KB).
    report: str
    #: The account's one free run on the Capsulate model; its tokens are not charged.
    freeRun: bool
    steps: List[RunStepRecord]
    replayed: int
    asked: int
    fixed: int
    waiting: RunWaiting
    outcome: RunOutcome
    error: str
    #: Time spent working; time waiting for a continue does not count.
    workMs: int
    startedAt: str
    finishedAt: str
    updatedAt: str


class RunContinueRequest(TypedDict, total=False):
    #: The answer to the run's question.
    values: Dict[str, Any]
    #: Steps to run instead of the stuck step.
    steps: List[SkillStep]
    action: Literal['retry', 'skip']
    note: str


class _SkillEnvironmentRequestBase(TypedDict):
    #: The capsule to save as the environment.
    sessionId: str


class SkillEnvironmentRequest(_SkillEnvironmentRequestBase, total=False):
    #: The procedure a launch runs once the capsule is ACTIVE ("" removes it; left out keeps the base version's).
    setup: str
    #: The size a launch uses (default the capsule's).
    size: str
    note: str
    state: Literal['draft', 'proposed', 'current']
    force: bool


class SkillEnvironmentResult(TypedDict):
    snapshot: Snapshot
    skill: Skill
    version: SkillVersion


class _MenuItemBase(TypedDict):
    name: str
    enabled: bool


class MenuItem(_MenuItemBase, total=False):
    shortcut: str
    checked: bool
    #: The entry opens a submenu.
    submenu: bool
    x: int
    y: int
    items: List[MenuItem]


class _MenusResultBase(TypedDict):
    menus: List[MenuItem]


class MenusResult(_MenusResultBase, total=False):
    window: str


class SkillCheckResult(TypedDict, total=False):
    name: str
    ok: bool
    error: str
    ms: int


class _SkillVersionBase(TypedDict):
    skillId: str
    version: int
    state: Literal['draft', 'proposed', 'current', 'old', 'rejected']
    source: Literal['ai', 'lesson', 'edit', 'fix', 'import', 'relearn', 'environment']
    #: SKILL.md (empty in version lists).
    skillMd: str
    spec: SkillSpec
    createdAt: str


class SkillVersion(_SkillVersionBase, total=False):
    """One immutable version of a skill's content."""

    teamId: str
    sourceRef: str
    note: str
    files: List[SkillFile]
    rehearsal: SkillRehearsal
    createdBy: str


class SkillVersionList(TypedDict):
    versions: List[SkillVersion]


class _SkillDetailBase(TypedDict):
    skill: Skill


class SkillDetail(_SkillDetailBase, total=False):
    version: SkillVersion


class _SkillFileInputBase(TypedDict):
    path: str


class SkillFileInput(_SkillFileInputBase, total=False):
    #: Text content (or contentB64).
    content: str
    contentB64: str
    contentType: str


class SkillWriteRequest(TypedDict, total=False):
    teamId: str
    #: The whole SKILL.md (frontmatter with name and description, then instructions).
    skillMd: str
    name: str
    description: str
    #: The SKILL.md body in Markdown.
    instructions: str
    spec: SkillSpec
    files: List[SkillFileInput]
    removeFiles: List[str]
    note: str
    state: Literal['draft', 'proposed', 'current']
    #: With state current, replace the current version without a passing rehearsal.
    force: bool
    source: Literal['ai', 'lesson', 'edit', 'fix', 'import', 'relearn', 'environment']
    sourceRef: str
    baseVersion: int


class SkillImportRequest(TypedDict, total=False):
    teamId: str
    #: The skill folder as a zip, base64 (at most 32 MiB).
    zipB64: str
    skillMd: str
    spec: SkillSpec
    files: List[SkillFileInput]
    state: Literal['draft', 'proposed', 'current']
    force: bool
    note: str


class SkillApproveRequest(TypedDict, total=False):
    #: Approve without a passing rehearsal.
    force: bool
    note: str


class SkillRollbackRequest(TypedDict):
    version: int


class SkillPatchRequest(TypedDict, total=False):
    status: Literal['active', 'archived']
    rehearseWeekly: bool


class _LaunchPendingBase(TypedDict):
    status: Literal['CREATING']


class LaunchPending(_LaunchPendingBase, total=False):
    retryAfterSec: int
    message: str


class UITreeResult(TypedDict, total=False):
    backend: Literal['atspi', 'uia', 'android', 'none']
    roots: List[UINode]
    nodeCount: int
    truncated: bool
    #: The scope the tree was taken in (absent from a capsule that predates it).
    scope: Literal['screen', 'all']
    #: How many elements of the listed windows a `screen` tree left out. Scroll, or ask for scope `all`, to reach
    #: them.
    offscreen: int


class FindElementResult(TypedDict, total=False):
    backend: str
    count: int
    matches: List[UIElement]


class WaitElementResult(TypedDict, total=False):
    backend: str
    found: bool
    waitedMs: int
    element: UIElement


class BrowserResult(TypedDict, total=False):
    ok: bool
    result: Dict[str, Any]
    #: Time spent inside the capsule
    driverMs: int


class RunActionsResult(TypedDict, total=False):
    #: Every step that is not optional succeeded
    ok: bool
    completed: int
    total: int
    #: Index of the step the run stopped at
    stoppedAt: int
    stopReason: Literal['step_failed', 'expectation_not_met', 'human_in_control', 'time_budget', 'cancelled']
    steps: List[RunStepResult]
    observation: RunStepResult
    #: The values the steps saved (save).
    variables: Dict[str, Any]
    ms: int
    #: The capsule's result page, where this call's steps and checks show
    resultUrl: str


class ClipboardResult(TypedDict, total=False):
    text: str


class WindowListResult(TypedDict, total=False):
    windows: List[WindowInfo]


class PixelResult(TypedDict, total=False):
    x: int
    y: int
    color: str
    r: int
    g: int
    b: int


class OCRWord(TypedDict, total=False):
    text: str
    x: int
    y: int
    w: int
    h: int
    #: Confidence, 0 to 100 (tesseract); left out on Windows
    conf: float


class OCRResult(TypedDict, total=False):
    backend: Literal['tesseract', 'winrt', 'none']
    text: str
    words: List[OCRWord]


class TraceEvent(TypedDict, total=False):
    at: str
    action: str
    detail: Dict[str, Any]


class TraceResult(TypedDict, total=False):
    sessionId: str
    count: int
    events: List[TraceEvent]


class RecordingPolicy(TypedDict, total=False):
    #: A Linux desktop launch that leaves out `record` is recorded (for the team, when given).
    desktopDefault: bool
    #: The platform's own default, before a team's switch.
    serverDefault: bool
    retentionDays: int
    #: A Linux desktop launch that leaves out `receipt` takes a receipt.
    receipts: bool
    #: The team's switch, when `teamId` is given.
    team: Literal['default', 'on', 'off']


class _LimitsBase(TypedDict):
    teamId: str
    #: `free`, `paid` or `custom`.
    tier: str
    #: `linux`, `windows` or exact template ids. A template id containing `windows` is Windows, every other one
    #: Linux.
    capsuleTypes: List[str]
    #: Minutes a capsule runs before it ends and is deleted; 0 means no limit.
    lifetimeMinutes: int
    #: Persistent computers the team may keep; 0 means none. After a plan ends, the ones beyond this number (the
    #: newest first) are kept but stay asleep.
    maxPersistent: int


class Limits(_LimitsBase, total=False):
    #: The sizes the team may launch; absent means every size.
    sizes: List[str]
    #: Capsule families the team may launch only after a purchase, even where `capsuleTypes` lets them through:
    #: `android` (a template id starting `android-`) on the free tier. Absent when none.
    paidOnly: List[str]
    #: Capsules the team may run at once; absent means no cap. Waking a persistent computer may go over it by
    #: `maxPersistent`.
    maxConcurrent: int


class ControlWaitResult(TypedDict, total=False):
    changed: bool
    control: ControlStatus


class WebhookTestResult(TypedDict, total=False):
    ok: bool
    delivery: WebhookDelivery


class LessonNoteResult(TypedDict, total=False):
    ok: bool
    frame: int


class LessonEventPage(TypedDict, total=False):
    events: List[LessonEvent]
    next: int


class LessonAudioResult(TypedDict, total=False):
    part: int
    chunks: int
    last: bool


__all__ = [
    'ActionError',
    'ApiKey',
    'AskRequest',
    'AskStatus',
    'AskWaitResult',
    'AttachVolumeRequest',
    'AudioCaps',
    'AudioCaptureRequest',
    'AudioCaptureResult',
    'AudioPlayRequest',
    'AudioPlayResult',
    'AvailabilityResponse',
    'BillingBalance',
    'BillingBalancePlanGift',
    'BillingBalancePlanGrant',
    'BrowserResult',
    'Bundle',
    'Capsule',
    'CapsuleStatus',
    'CatalogArtifact',
    'ClickRequest',
    'ClipboardResult',
    'ConsoleLink',
    'ControlRequest',
    'ControlStatus',
    'ControlStatusLesson',
    'ControlWaitResult',
    'CreateApiKeyRequest',
    'CreateCapsuleRequest',
    'CreateCapsuleRequestScreen',
    'CreateDemoRequest',
    'CreateVolumeRequest',
    'CreatedApiKey',
    'DemoLaunchRequest',
    'DemoLaunchResult',
    'DemoLink',
    'DemoRunView',
    'DemoRunViewLines',
    'DemoSession',
    'DemoStartRun',
    'DestroyResult',
    'DigestStep',
    'DragRequest',
    'EgressPolicy',
    'ElementActionRequest',
    'ElementActionResult',
    'ElementSelector',
    'EnvRequest',
    'EnvSetResult',
    'Error',
    'ExecRequest',
    'ExecResult',
    'FileReadResult',
    'FileUploadRequest',
    'FileWriteResult',
    'FindElementResult',
    'Frame',
    'Guest',
    'GuestInvite',
    'GuestInviteResult',
    'GuestPermissionRequest',
    'HandoffResult',
    'InboxItem',
    'InputResult',
    'KeyRequest',
    'LaunchError',
    'LaunchPending',
    'Lesson',
    'LessonArtifacts',
    'LessonArtifactsAudio',
    'LessonAudioResult',
    'LessonDigest',
    'LessonEnvDiff',
    'LessonEvent',
    'LessonEventPage',
    'LessonNoteResult',
    'LessonOptions',
    'LessonStartRequest',
    'Limits',
    'MenuItem',
    'MenusResult',
    'MeterRate',
    'MouseButton',
    'MoveRequest',
    'NothingCaptured',
    'OCRResult',
    'OCRWord',
    'OpenRequest',
    'OpenResult',
    'PenCaps',
    'PenCurve',
    'PenRequest',
    'PenRequestTaper',
    'PenResult',
    'PenSample',
    'Permission',
    'PixelResult',
    'PlanAvailability',
    'PlanRate',
    'PortForward',
    'PortForwardRequest',
    'PricingResponse',
    'Readiness',
    'Recording',
    'RecordingList',
    'RecordingPolicy',
    'RecordingStatus',
    'Rect',
    'RegionAvailability',
    'Run',
    'RunActionsResult',
    'RunChanges',
    'RunChangesCounts',
    'RunContinueRequest',
    'RunFileChange',
    'RunLimits',
    'RunModel',
    'RunModelOptions',
    'RunModelOptionsCapsulate',
    'RunOutcome',
    'RunPackageChange',
    'RunRecording',
    'RunRequest',
    'RunResult',
    'RunResultChecks',
    'RunResultRecording',
    'RunResultSteps',
    'RunStepRecord',
    'RunStepResult',
    'RunTotals',
    'RunUndo',
    'RunUsage',
    'RunWaiting',
    'ScreenInfoResult',
    'ScreenInfoResultCursor',
    'ScreenSizeRequest',
    'ScreenSizeResult',
    'ScreenshotRequest',
    'ScreenshotResult',
    'ScrollRequest',
    'Secret',
    'SecretRequest',
    'SecretUpdate',
    'SessionIdBody',
    'SessionUsage',
    'ShareRequest',
    'Skill',
    'SkillApp',
    'SkillApproveRequest',
    'SkillCheckResult',
    'SkillDetail',
    'SkillEnvironmentRequest',
    'SkillEnvironmentResult',
    'SkillFile',
    'SkillFileInput',
    'SkillImportRequest',
    'SkillLaunch',
    'SkillList',
    'SkillParam',
    'SkillPatchRequest',
    'SkillProcedure',
    'SkillRehearsal',
    'SkillRollbackRequest',
    'SkillSpec',
    'SkillSpecChecks',
    'SkillSpecEnvironment',
    'SkillSpecEnvironmentFingerprint',
    'SkillSpecTraps',
    'SkillStats',
    'SkillStep',
    'SkillVersion',
    'SkillVersionList',
    'SkillWriteRequest',
    'Snapshot',
    'SnapshotCreateRequest',
    'SnapshotList',
    'Surface',
    'TeamMember',
    'TeamRecording',
    'TeamRunLimits',
    'TeamSummary',
    'Template',
    'TouchCaps',
    'TouchContact',
    'TouchRequest',
    'TouchResult',
    'TouchSample',
    'TraceEvent',
    'TraceResult',
    'TypeRequest',
    'TypeSecretRequest',
    'TypeSecretResult',
    'UIElement',
    'UINode',
    'UITreeResult',
    'UndoResult',
    'Volume',
    'VolumeAttachResult',
    'VolumeList',
    'WaitElementResult',
    'WaitForRequest',
    'WaitForResult',
    'Webhook',
    'WebhookDelivery',
    'WebhookEvent',
    'WebhookRequest',
    'WebhookTestResult',
    'WindowActionRequest',
    'WindowActionResult',
    'WindowInfo',
    'WindowListResult',
]
