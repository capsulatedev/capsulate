# Changelog

`@capsulate/sdk`. The four doorway packages (sdk, cli, mcp, ai-tools) share a version.

## 0.8.3 (2026-12-13)

- A long exec (a `timeoutSec` over 90) no longer gives up when a deploy of the API briefly leaves the edge without a route: a wait answered with the edge's plain-text "404 page not found" is asked again like a 502, and each wait is asked up to 8 times over about 50 s (was 4 over 12 s) while the command runs on in the capsule (BUG-135). The API's own 404 for a capsule that is gone still ends the exec at once.
- `rollback()` works at your plan's capsule limit, as on Free (BUG-166, decision 79): the API lets the restore of the running capsule through and destroys the old one once the restore is up, so you never hold two. No client change; the comment says so.

## 0.8.2 (2026-12-11)

- Long commands work through the API (BUG-127, BUG-131): `exec` and `run` wait for the whole `timeoutSec` (default 30, at most 600). Through api.capsulate.dev one call ends after about 2 minutes (its edge answers HTTP 524), and 0.8.1 also cut every request at the client's own 120 s ("This operation was aborted") while the command ran on. Now a command with a `timeoutSec` up to 90 runs in one call, which the client waits for even past its `timeoutMs`; a longer one runs as a background job in the capsule (`/tmp/capsulate-exec-<id>`, as the same user, in the same folder, with the same stdin and variables), and the client waits for it in calls of at most about a minute each, then reads its output and removes the files. The answer is the same `ExecResult`. No server change is needed. A Windows program (PowerShell, a `.exe`) keeps the single call, and an edge timeout on it says so ("The API's gateway stopped waiting for this command (HTTP 524) ... The command is still running in the capsule") instead of a bare "Request failed with status 524". A request the client itself stops waiting for says so too ("No answer to POST ... within 120 s: the client stopped waiting").
- `ExecResult.timedOut` is typed: the command outlived its timeout, `exitCode` is -1, and it goes on running. With a timeout over 90 s the answer also has the output so far and `ExecResult.outputDir`, the folder where the rest goes (`out` and `err`, removed after a day).
- `Snapshot.bytes` and `Template.bytes`: the size the API sends (BUG-128). The types said `sizeBytes`, which the API never sent, so every checkpoint read as 0 B. Snapshots, checkpoints and saved templates also carry `sizeBytes` as a copy of `bytes` (deprecated) for code written against 0.8.1.
- A refusal's next step is in the error's message: when the API names one (`suggestion`, for example "Free accounts run one capsule at a time. Destroy the one that is running, or buy credits to run more at once." after a refused second launch), `CapsulateError.message` ends with it, so the CLI, the MCP server and agents show it. It stays on `CapsulateError.body.suggestion` (BUG-121).

## 0.8.1 (2026-12-10)

- Demo links default to `1c2g`, a size every plan runs (was `2c4g`, which a Free account is refused; BUG-94).
- `region` takes a region code from the availability list (`hel1`, `fsn1`) or a country code (`FI`, `DE`); the type says so (BUG-103).
- `Capsule` type: `ephemeralSshCert`, and the login fields say they come in the launch's answer only (SEC-151: the API no longer reads them back to an API key). `refresh()` and `launch()` keep the launch's login when a read leaves it out.
- The phone's screen size (FEAT-59): `phone.setScreen("tablet")` or `phone.setScreen({ width: 1080, height: 1920, dpi: 400 })` changes an Android capsule's phone to a preset (`phone` 720x1280 at 320 dpi, `phone-large` 1080x2400 at 420, `tablet` 1600x2560 at 320, `tablet-landscape` 2560x1600 at 320) or a size of your own, and the capsule's screen with it. It returns once the screen shows the phone again (about 7 s), with `changed: false` when the phone already had that size. Types `ScreenPreset`, `ScreenSize`, `ScreenSizeResult`. Needs the server release with `POST /sessions/{id}/screen/size`.
- The phone of an Android capsule (FEAT-44): `capsule.phone` and `capsules.phone(id)` return a `Phone` whose verbs (`screenshot`, `tap`, `longPress`, `swipe`, `stroke`, `scroll`, `type`, `key`, `back`, `home`, `recents`, `uiTree`, `findElement`, `waitElement`, `elementAction`, `tapElement`, `screenInfo`) send `surface: "android"` and act on the phone itself, in its own pixels. A phone that is still waking up (a few seconds after a take from the warm pool, up to about 25 s after a cold create) is waited for: the API answers 503 `phone_not_ready` with a Retry-After, and each call tries again until `phone.readyWaitMs` (default `PHONE_READY_WAIT_MS`, 60 s) has passed. A capsule without a phone is refused at once with 409 `no_phone`.
- `CapsulateError.retryAfterSec`: the seconds of a response's Retry-After, when the API sends one.

## 0.8.0 (2026-12-09)

- Results (FEAT-43): `capsule.result()` and `capsules.result(id)` read a run's result: each step with its check (every `runActions` step's `expect`, and the check steps of skill runs), the verdict (`passed`, `failed` or `none`), the run's recordings and its skill runs. Live while the capsule runs, and kept after it ends as long as its recordings. `Capsule.resultUrl` and `RunActionsResult.resultUrl` link the page a person opens (signed in with the capsule's team).
- Recording a run: `capsules.create({ record })` records the screen of a Linux desktop run from launch to the end. Left out, the server's default applies (`recordings.policy()` says it and how many days a run's recordings are kept); `record: false` turns it off for the run. `Capsule.recorded` says whether a launch records. `Recording` gained `bytes`, `startedAt`, `endedAt`, `retentionTier` and `expiresAt` (when it is deleted).
- A launch with an API key and no team set (no `teamId` argument, option or `CAPSULATE_TEAM_ID`) no longer asks `GET /teams` first: the API launches into the key's own team. One round trip less on every first launch of a program. A signed-in user (a token) still looks the team up once.
- Exec-ready launches (decision 68): `capsules.create({ waitFor })` and `Capsule.ready`. With the API's exec-ready launch, a plain headless launch answers as soon as commands and files work, while the SSH login and forward finish in the background; until they have, the capsule carries `ready` (`exec`, `ssh`, `console`, and `error` if the login could not be set up). `waitFor: "ssh"` answers only once SSH works, as before. Desktops, your own `ephemeralPublicKey` and any other launch option always answer once everything works, and calls that need the login (console, links, port forwards, snapshots, volumes) wait for it by themselves. The API turns this on in a server release after 0.8.0; until then it ignores `waitFor`, every launch answers once everything works, and `ready` is absent.
- Persistent computers: `capsules.create({ persistent: true, idleMinutes: 30 })` keeps the computer with no time limit; it sleeps after `idleMinutes` without use (5 to 1440, default 15) and the next call to it wakes it with its files, apps and sign-ins (`resume()` wakes it too). Asleep, its status is `SUSPENDED` and only its disk and memory are billed. Linux only, for teams whose plan includes persistent computers (otherwise 403). `Capsule.persistent` and `Capsule.idleMinutes` show it. `idleMinutes` without `persistent` throws a `CapsulateError` before anything is sent.
- Network allowlists: `capsules.create({ egress: { allow: ["pypi.org", "*.pythonhosted.org", "203.0.113.0/24"] } })` launches a capsule that can open connections only to the listed IPv4 addresses, CIDR ranges and domain names, and resolves only the listed names; `{ allow: [] }` takes it off the internet. `Capsule.egress` shows a capsule's list. A region that cannot enforce a list refuses the launch with `unavailable` instead of starting it without one.
- The API key or token is sent only to an `https://` base URL. Plain `http://` is accepted on `localhost`, `127.0.0.0/8` and `::1`; anywhere else the client throws before any request is sent, unless you pass `allowInsecureBaseUrl: true` or set `CAPSULATE_ALLOW_INSECURE_BASE_URL=1`. Other schemes and malformed URLs are refused. `checkBaseUrl` and `isLoopbackHost` are exported.

## 0.7.1 (2026-11-14)

- `runs.wait` asks again when the network drops a poll (a reset, or a gateway's 502, 503 or 504), a little later each time, until its deadline: the run lives on the server and goes on either way. Other errors are thrown as before.
- An id of `.` or `..` (or `%2e`) is refused with a `CapsulateError` before any request is sent. Such an id passed `encodeURIComponent` unchanged and the URL parser climbed a level, so `capsules.snapshots.delete(id, "..")` reached `DELETE /sessions/{id}`, which destroys the capsule.

## 0.7.0 (2026-10-13)

- Skills: `cap.skills` (create, versions, approve, reject, roll back, import and export a folder or zip, save a capsule as a skill's environment, rehearse, weekly rehearsals). A skill is an Agent Skills folder (`SKILL.md`) plus `capsulate/skill.json`: its environment, inputs, procedures, checks and traps.
- `cap.capsules.launch({ skill })` starts a skill's environment and runs its setup; `runActions` takes `use` (a skill's procedure, with args), `frames`, `pixel`, `menus`, `check` and `save`.
- Runs: `cap.runs` (start in the background, read with a long poll, answer an `ask`, retry, skip or replace a failed step, cancel). `cap.inbox.list()`: what waits for someone.
- Lessons: `cap.lessons` (start, note, mark, pause, resume, finish, discard, events, digest, keyframes, draft, `onCapsule`, `addAudio` for the teacher's voice); start options `video` and `voice`.

## 0.6.0 (2026-10-12)

- `setCare(care)` on the `Capsule` handle and the `capsules` resource, and `ControlStatus.care`: how carefully the AI checks its work on a screen. `quick`: plan the whole job and run it in as few runs as possible, looking at the screen only to learn something or when a step failed; `careful`: check after every step; `balanced` is the default.
- `stroke(points, { smooth, closed, stepMs, button })` drags along a path of `[x, y]` points: curves, circles, a signature, any shape a hand draws. `smooth` draws a curve through the points, `closed` returns to the first one, `stepMs` is the pause between points (8 ms by default). `drag()` is unchanged.
- `runActions` takes up to 200 steps (was 50); a `drag` step takes a `path` too.

## 0.5.0 (2026-10-11)

- Visible mode: `setVisible(visible)` on the `Capsule` handle and the `capsules` resource, and `ControlStatus.visible`. On, the person wants to watch the whole task, so the AI does every step on the screen; off (the default), it works through commands first and uses the screen when it matters.
- `run(code, { lang: "powershell" })` runs a snippet in a Windows desktop's PowerShell, in the desktop session (about 0.3 s).
- `runActions` takes command and file steps: `exec` (`{ cmd, cwd?, env?, timeoutSec? }`; its timeout is cut to what is left of the run), `write_file` (`{ path, content }` or `{ path, contentB64 }`) and `read_file` (`{ path, maxBytes? }`; a text file also comes back as `text`). They are not screen input, so they run while a person holds the screen. One run can write a file and then open it on the screen.

## 0.4.1 (2026-10-10)

- `capsules.create` (and `launch`) sends an `Idempotency-Key` and asks again with it while the capsule is still being created (the API answers `202` with `status: "CREATING"`) or when a gateway or the network drops the request (502, 504, 520 to 524, no answer). It never asks again after a refusal such as no capacity, so it always gets the one capsule it launched. A cold-created Windows capsule takes minutes, longer than a gateway keeps a request open. `CreateCapsuleOptions.idempotencyKey` picks the key (to resume a launch from another process), `createTimeoutMs` changes the 15 minute limit; after it, the error names the key.
- `rollback` (on the handle and the `capsules` resource) restores the same way: a restore boots a clone and, on Windows, prepares its desktop, so it sends a key and asks again too (`idempotencyKey`, `createTimeoutMs`).
- Requests take per-call headers (`RequestOptions.headers`).
- `Capsule.sharedScreen`: the console shows the live shared screen, now on Windows desktops too (their VM screen, where the console used to be a separate RDP session).

## 0.4.0 (2026-10-10)

- The complete toolset (LCU M2.6), on the `Capsule` handle and the `capsules` resource, served on Linux and Windows alike: `elementAction(action, selector, { value, window, index })` acts on an element without coordinates (`set_value`, `clear`, `toggle`, `expand`, `collapse`, `invoke`, `select` with an option by name, `focus`, `scroll_into_view`), with the `setValue(selector, value)` shortcut on the handle; `windowAction(action, { id | title }, { x, y, w, h })` (`minimize`, `maximize`, `restore`, `close`, `move`, `resize`, `focus`); `open(target, { kind, waitMs })` opens a URL, a file or an app by name and can wait for its window; `waitFor(condition, ...)` waits in the capsule for `present`, `absent`, `enabled`, `text`, `window` or `screen_stable` without holding up other calls; `screenInfo()`. `screenshot({ format, quality, scale, x, y, w, h })` returns JPEG, a scaled image or a region (a 1280x800 screen goes from about 42 KiB to 10 KiB as JPEG at half scale). `runActions` takes `element`, `window`, `open`, `wait_for` and `screen` steps. `CapsulateError.code` gives the machine code of a refused call (`not_found`, `unsupported`, `human_in_control`).
- `setPace(pace)` on the `Capsule` handle and the `capsules` resource: `natural` or `presentation` glide the pointer, type at a readable rate and leave a beat between the steps of a run while a person watches; `fast` is the default. `ControlStatus.pace`.
- The browser fast path (LCU M2): `capsule.browser` and `cap.capsules.browser(id)` drive the agent's own Chrome in a desktop capsule at page speed: `open`, `navigate`, `tabs`, `snapshot` (an outline with refs), `click`, `fill` (the value is never echoed), `select`, `press`, `scroll`, `wait`, `text`, `eval`, `screenshot`, and `run(verb, fields)`.
- `runActions(steps, { observe })` on the `Capsule` handle and the `capsules` resource: several steps in one call, run back to back on the server, stopping at the first that fails; `expect` waits for what should follow a step, `optional` lets one fail, `observe` returns a look at the end. Types `RunStep`, `RunActionsResult`, `RunStepResult`.
- A machine error code with a message (`422 browser_error`) now throws with the message.

## 0.3.0 (2026-10-09)

- Fix: `capsules.list()` and `history()` return `[]` when the team has no capsules (the API answers `null`), which made the MCP `capsulate_list` tool fail.
- Live computer use (target 0.3.0), on the `capsules` resource and the `Capsule` handle: `control`, `takeControl`, `releaseControl`, `handoff(note, {wait, timeoutMs})`, `waitForHandback`, `waitControl`, `say`, `consoleLink({mode, ttlSec})`, `revokeConsoleLinks`. `CapsulateError.isHumanInControl` marks an input refused because a person holds the screen.
- `checkpoint`, `listCheckpoints` and `rollback` on the `capsules` resource, addressed by session id (`cap.capsules.checkpoint(id, name)`), matching the methods on the `Capsule` handle.

## 0.2.0 (2026-09-12)

- Deep computer-use verbs `uiTree`, `findElement`, `waitElement`, `clipboardGet`, `clipboardSet`, `windowList`, `windowFocus`, `ocr`, `trace`; `checkpoint`, `listCheckpoints`, `rollback`; the find-act-verify helpers `findAndClick`, `clickText`, `fillByName`, `locate`, `verify`, `report`; optional `screenshot` and `screenshotDelayMs` on every input verb to get a frame back after the action.
- Repository moved to `github.com/capsulatedev/capsulate`.

## 0.1.0 (2026-06-18)

- First public release of `@capsulate/sdk`, `@capsulate/cli`, `@capsulate/mcp` and `@capsulate/ai-tools`.
