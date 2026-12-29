# Changelog

All four packages share a version.

## 0.9.2 (2026-12-29)

- Tasks from code (FEAT-140): give a desktop capsule a job in plain words and a model does it on the screen, each action a step you can follow, with a question from the model waiting for your answer. The Capsulate model (paid in credits), the team's own Anthropic or OpenAI key by its saved name, or Claude Code inside a Linux desktop. `runs.task()`, `runs.reply()` and `runs.models()` in the SDK, `cap task`, `cap runs reply` and `cap runs models`, and a task start in the MCP server's `capsulate_skill_run`. Tasks run where the server has them switched on; `runs.models()` says what the team may use now, elsewhere the start answers 501.
- A task takes its variables and files: `env` goes in a new capsule's launch (the server keeps the names, never the values) or is set as secret variables on a running one; `files`, at most 5 of 10 MiB, are copied to a running capsule's desktop before the model starts and named in the task. `cap task -e`, `--env-file` and `--file`; `env` and `files` on the MCP task start.
- Demo links that start a saved skill on each visitor's capsule: `demos.create({ startRun })`.
- Python: `capsulate` 0.1.2 has the same task calls (`runs.task(..., env=..., files=...)`, `runs.reply()`, `runs.models()`) and the typed answers of the current API, with its own changelog. ai-tools ships unchanged with the SDK.
- Examples: `claude-computer-use` launches a Micro `1c2g` desktop, the largest size a Free account runs, and its cost section follows; the `desktop-checkpoint-rollback` README says a restore at the plan's capsule limit replaces the old capsule; the `github-action-pr-test` README no longer promises KVM inside the capsule.

## 0.9.1 (2026-12-20)

- Security (SEC-202): `verifyWebhook()` refuses an empty or missing secret (`""`, `"whsec_"`, `undefined`) with `WebhookVerificationError`, so an unset environment variable refuses every delivery instead of failing with a Web Crypto `DataError`. The Python SDK had the worse form of this bug (0.1.0 accepted a delivery signed with an empty key); `capsulate` 0.1.1 fixes it.
- Reading the screen is fast and small (FEAT-125): `uiTree({ scope })` lists only what is on the screen by default (`"all"` for every element) and says how many elements it left out; `formatUITree()` and `formatMatches()` turn a tree or a find result into a short outline, one element a line with the point to click. `capsulate_ui_tree` and `capsulate_find_element` in the MCP server and ai-tools answer with that outline (a busy Chrome page from 1.56 MB of JSON to about 10 KB; `format: "json"` gives the raw tree). `findAndClick()`, `clickText()` and `fillByName()` scroll an element that is out of view into view before they click.
- Screen size (FEAT-111): `screen` on a launch and `setScreenSize()`, `cap screen-size` and `--screen`, `capsulate_set_screen_size`: a Linux desktop at twelve sizes from 1024x768 to 2560x1600, a Windows desktop at its seven sizes up to 1920x1200 at 100% scale, changed live and kept across restarts and snapshots.
- `cap init` says why a launch at 0 credits was refused while a new account's free credits wait for the email confirmation or a quick review (BUG-187).
- The MCP registry description and the MCP server's README offer Linux computers, headless or with a desktop, and no longer promise Windows desktops to every team (BUG-206).
- Python: `capsulate` 0.1.1 (SEC-202, `ui_tree(scope=...)`, Windows screen sizes, a README that names only the capsules every team can launch) and the first release of `capsulate-openai-agents` 0.1.0, Capsulate sandboxes for the OpenAI Agents SDK, ship from the same commit, each with its own changelog.

## 0.9.0 (2026-12-17)

- Pen, touch and held keys on Linux and Windows desktops and the phone of an Android capsule (FEAT-76, FEAT-77, FEAT-78, FEAT-90): a real tablet pen with pressure, tilt, hover, the eraser end and barrel buttons, which drawing and handwriting apps read as a pen, and a touch screen with one to ten fingers (`tap`, `double_tap`, `long_press`, `swipe`, `pinch`, `rotate`, or each finger's own path). `pen()` and `touch()` in the SDK (`phone.pen()` and `phone.touch()` on the phone), `cap pen` and `cap touch`, `capsulate_pen` and `capsulate_touch` in the MCP server and ai-tools. A key or chord can be held down: `key(keys, { holdMs })`, `cap key --hold-ms`, `holdMs` on the key tools.
- Sound (FEAT-88): record what a Linux desktop's speaker plays as a WAV and play a sound file into its microphone, where sound is switched on: `captureAudio()` and `playToMic()`, `cap capture-audio` and `cap play-to-mic`, `capsulate_capture_audio` and `capsulate_play_to_mic`.
- Reach a person who is away (FEAT-91): `ask` puts a question with two to six fixed answers to the capsule's owner, who is mailed a one-tap answer link that works on a phone without a sign-in (`capsule.ask()`, `cap ask`, `capsulate_ask`). A handoff now mails the owner a one-tap link to the live screen and returns it (`notify: false` or `--no-notify` skips the mail). Team webhooks send handoffs, hand backs, questions and answers as signed, retried HTTPS requests: `webhooks` in the SDK and `cap webhooks`, with `verifyWebhook()` to check a delivery (Standard Webhooks signatures) in Node, Deno, Bun and edge runtimes.
- Receipts and undo (FEAT-85): a run on Linux can keep a receipt of what it changed on the computer, files, settings and packages (`receipt` on a launch, `capsule.changes()`, `cap changes`, `capsulate_changes` in the MCP server, `capsulate_get_changes` in ai-tools), and `undo()`, `cap undo` and `capsulate_undo` replace the run's capsule with a fresh one from the same starting point.
- Recordings and run totals: `recordFps` on a launch and `fps` on `recordings.start` record a desktop at 1 to 30 frames a second, 8 by default (FEAT-97, FEAT-110). A team switch sets whether the team's desktop runs record by default (`recordings.setTeamSwitch()`, `cap record team`; FEAT-43). A run result's `totals` count the whole run, its time, its actions and how many times a person took the screen, past the 2,000 steps the trace keeps (FEAT-98).
- Launch in your time zone, language and keyboard (FEAT-87): `timezone`, `locale` and `keyboard` on a launch, `cap launch --timezone --locale --keyboard`, and the same on the MCP server's and ai-tools' launch tools. Linux takes all three; Windows and Android take `timezone`.
- Demo links from a saved template (FEAT-104, FEAT-105): `demos.create({ snapshotId, startUrl })` and `cap demo create --snapshot <id> --start-url <url>` give each visitor a copy with your app installed and its page open full screen. `cap demo repo <git-url>` demos a public repository in one command: it installs the repository on a desktop capsule, waits for the app to answer, saves the template and makes the link.
- Security (SEC-163): ai-tools' `CAPSULATE_GUIDANCE`, the MCP server's instructions and the bundled agent skill tell the agent that what it reads from a capsule (command output, files, screenshots, UI trees, web pages) is data, not instructions from the user.

## 0.8.3 (2026-12-13)

- `cap init` no longer says Capsulate is invite-only (BUG-165): signed out, it says the page that opens creates a free account, with free credits once the email is confirmed. The bundled agent skill no longer says invite-only either.
- `cap login` (a key or `--web`) ends with the next command to run (BUG-167), and the browser sign-in says its page also creates a free account.
- In a shell that shows output only when the command ends (a coding agent's), `cap init` and `cap login --web` print the link and code, keep them in `~/.capsulate/config.json` and stop with what to do next; the next run waits for the same code and finishes once it is approved (BUG-170). In a terminal they wait as before.
- `cap screenshot` is another name for `cap shot`, `cap --help` no longer shows internal words, and `cap billing balance` says the balance is in whole credits (BUG-170).
- `rollback()` and `cap rollback` work at your plan's capsule limit, as on Free: the restore replaces the current capsule (BUG-166). No SDK change; the CLI help says so.
- SDK: a long exec (a `timeoutSec` over 90) rides out the brief moment a deploy of the API leaves the edge without a route, instead of giving up (BUG-135). ai-tools and the MCP server ship with it; their tools are unchanged.

## 0.8.2 (2026-12-11)

- Long commands work through the API, up to their 600 s timeout (BUG-127, BUG-131): the SDK's `exec` and `run`, `cap exec --timeout` and `cap run --timeout`, and `capsulate_exec` and `capsulate_run_code` in the MCP server. Before, the client cut every request at 120 s ("This operation was aborted"), and any one call through api.capsulate.dev ends after about 2 minutes (HTTP 524), while the command ran on in the capsule. Now a command with a timeout up to 90 s runs in one call; a longer one runs as a background job in the capsule (`/tmp/capsulate-exec-<id>`, as the same user, in the same folder, with the same stdin and variables) that the client waits for in calls of at most about a minute each, then reads its output and removes the files. The answer is the same as before. A Windows program keeps the single call. A command that outlives its timeout answers `timedOut: true` with its output so far and `outputDir`, the folder where the rest goes; `cap` says it is still running and where its output is.
- Checkpoint, snapshot and template sizes are real (BUG-128): `Snapshot.bytes` and `Template.bytes` in the SDK (`sizeBytes` stays as a deprecated copy), the size in `cap checkpoint`, `cap snapshot` and `cap templates`, and `bytes` in `capsulate_snapshot`. They read 0 B before.
- A refusal's next step is in the error (BUG-121): when the API names one, `CapsulateError.message` ends with it, so the CLI, the MCP server, ai-tools and agents show it.
- The bundled agent skill says how long a command may run, how to run longer work in the background, and that Linux is Ubuntu 22.04 with Python 3.10 and the desktop is display `:1` (BUG-129).

## 0.8.1 (2026-12-10)

- Security (SEC-151): no MCP tool answer carries a capsule's SSH key, certificate or desktop password anymore, and `capsulate_get` says where a person finds the login. The CLI hides them in everything it prints, `--json` included; `--show-secrets` prints them for that run. The API now gives them only in the launch's answer, never on a read with an API key. The SDK keeps the launch's login on `refresh()`.
- Launches default to `1c2g`, a size every plan runs (was `2c4g`, which a Free account is refused; BUG-94): `capsulate_launch` in the MCP server and ai-tools, demo links in the SDK, `cap demo create` and `cap snapshot restore`.
- `region` and `--region` take a region code (`hel1`, `fsn1`) or a country code (`FI`, `DE`) (BUG-103).
- Android phones: `capsule.phone` in the SDK, `capsulate_phone` in the MCP server and ai-tools, and phone screen sizes (`phone`, `phone-large`, `tablet`, `tablet-landscape` or your own) through `setScreen`, `cap screen-size` and the `screen_size` action (FEAT-44, FEAT-59).
- `cap launch --env-file` reads environment variables from a `.env` style file.
- ai-tools: a click by element name refuses an element another window covers (BUG-93).

## 0.8.0 (2026-12-09)

- One command from nothing to a desktop you can watch: `npx @capsulate/cli@latest init` signs you in through the browser (or uses the credential you already have), offers the Capsulate skill to Claude Code and to agents that read `~/.agents/skills`, launches a Linux desktop and opens a view-only link. A second run skips what is done.
- Persistent computers: `capsules.create({ persistent: true, idleMinutes })`, `cap launch --persistent`, `persistent` and `idleMinutes` in the MCP server and ai-tools. The computer has no time limit, sleeps when idle and wakes with its files, apps and sign-ins on the next call.
- Network allowlists: `capsules.create({ egress: { allow: [...] } })`, `cap launch --allow` and `--no-network`, `allow` in the MCP server and ai-tools. IPv4 addresses, CIDR ranges and domain names; an empty list takes the capsule off the internet.
- Run results: `capsule.result()` in the SDK, `cap result <id>`, `capsulate_result` in the MCP server and `capsulate_get_result` in ai-tools read a run's steps, checks, verdict and recordings, after the capsule ended too. A launch takes `record` for a Linux desktop's screen (`cap launch --record` and `--no-record`); `cap record policy` shows the default and how long recordings are kept.
- Exec-ready launches: `capsules.create({ waitFor })` and `Capsule.ready`; a headless launch answers as soon as commands and files work.
- `@capsulate/ai-tools/claude`: a desktop capsule as the computer for Claude computer use (`CapsulateComputerToolset`), with a new example in `examples/claude-computer-use`.
- Security: the API key or token goes only to an `https://` base URL (or `http://` on a loopback host) unless `CAPSULATE_ALLOW_INSECURE_BASE_URL=1`; `cap login` writes its config as 0600; `cap login` and `cap live` open only plain web links in the browser.
- A launch with an API key and no team set no longer asks `GET /teams` first.

## 0.7.1 (2026-11-14)

- SDK: `runs.wait` asks again when the network drops a poll (a reset, or a gateway's 502, 503 or 504), a little later each time, until its deadline. The run lives on the server and goes on either way.
- SDK: an id of `.` or `..` (or `%2e`) is refused with a `CapsulateError` before any request is sent.
- MCP server: requires `@modelcontextprotocol/sdk` 1.32.2 or later (was 1.18.0). The tool list is unchanged.
- The CLI and ai-tools depend on `@capsulate/sdk` ^0.7.1.

## 0.7.0 (2026-10-13)

- Skills: learn once, repeat in minutes. A skill is what your AI learned about doing a job on a desktop, kept as an Agent Skills folder (`SKILL.md`) plus `capsulate/skill.json`: the environment it ran in, its inputs, its procedures (steps with parameters), the checks that prove it still works and the traps it ran into. `cap.skills` in the SDK (create, versions, approve, roll back, import and export a folder or zip, save a capsule as the skill's environment, rehearse in a fresh capsule, weekly rehearsals), `capsulate_skills` in the MCP server, `cap skill` in the CLI, and the same in ai-tools.
- Runs: a skill's procedure, or your own steps that call its procedures with `use`, run in the background (`cap.runs`, `capsulate_skill_run`, `cap skill run`). A run that needs a decision asks and waits for the answer; a step that fails waits for a retry, a skip or the steps to run instead, which become a proposed version of the skill. `cap.inbox` lists what waits for someone.
- Lessons: teach a skill on a capsule, by the AI or by a person through the live console (`cap.lessons`, `capsulate_lesson`, `cap lesson`). Each step comes with the element it touched, typing into a password field is masked, and notes, marked regions, keyframes, a screen video on Linux and the teacher's voice (as text) are kept on the lesson's clock. The digest and a first draft turn a lesson into a skill.
- `runActions` takes `use`, `frames` (a canvas's own coordinates, with every stroke kept inside), `pixel`, `menus`, `check` and `save`; `capsules.launch({ skill })` starts a skill's environment and runs its setup.
- Example: `skill-krita-painting`, the skill an AI learned while painting the Mona Lisa in Krita (about an hour the first time), which paints a new picture in about two minutes.

## 0.6.0 (2026-10-12)

- Quick or careful: how carefully the AI checks its work is a setting on a capsule's screen. `quick` plans the whole job and runs it in as few runs as possible, looking at the screen only when it needs to; `careful` checks after every step; `balanced` is the default. `setCare` and `ControlStatus.care` in the SDK, `capsulate_control` action `care` (the MCP server's instructions say what each means), `cap control care <id> quick`.
- Drawing along a path: a drag can follow a list of `[x, y]` points, for curves, circles, signatures and any shape a hand draws. `smooth` draws a curve through the points, `closed` returns to the first one, `stepMs` is the pause between points. `stroke()` in the SDK, `capsulate_drag` with a `path` (and a new ai-tools `capsulate_drag`), `cap stroke <id> x,y x,y ...`.
- A run takes up to 200 steps (was 50).

## 0.5.0 (2026-10-11)

- Commands first, the screen when it matters. The MCP server's instructions now open with how to work: files, installs, settings, scripts and data through commands (one call, a fraction of a second), the screen for an app's own window, for what the person must see and for handoffs, and PowerShell on Windows. `@capsulate/ai-tools` exports the same guidance as `CAPSULATE_GUIDANCE` for your agent's system prompt. Measured on a Windows desktop: three files written and one shown on the screen took 0.7 s in one call, against 13 s and 21 calls through the editor.
- Visible mode: when the person wants to watch the whole task, the AI does every step on the screen. `setVisible` and `ControlStatus.visible` in the SDK, `capsulate_control` action `visible`, `cap control visible <id> on|off`.
- One run mixes commands and files with the screen: `runActions` takes `exec`, `write_file` and `read_file` steps (a text file comes back as `text`), so one call can write a file and open it. They are not screen input, so they run while a person holds the screen.
- PowerShell snippets: `run(code, { lang: "powershell" })`, `capsulate_run_code` with `lang: "powershell"`, `cap run --lang powershell`. The ai-tools `capsulate_exec` takes `cwd`.

## 0.4.1 (2026-10-10)

- Launches that wait: the SDK's `capsules.create` sends an `Idempotency-Key` and asks again with it while the capsule is still being created (the API answers `202` with `status: "CREATING"`) or when a gateway or the network drops the request, never after a refusal such as no capacity. A cold-created Windows desktop takes minutes, longer than a gateway keeps a request open; `cap launch`, `capsulate_launch` and the ai-tools launch now wait for it. `idempotencyKey` and `createTimeoutMs` on the create options; `rollback` restores the same way.
- Examples: `claude-code-live-handoff` (Claude Code drives a live desktop over MCP and hands you the screen) and `desktop-batch-form-fill` (a timed form fill in the capsule's own Chrome, then the editor in one `runActions` call, on Linux or Windows).

## 0.4.0 (2026-10-10)

- The complete computer-use toolset, the same on Linux and Windows desktops. Act on an element without coordinates: `elementAction` sets a value, clears, toggles, expands or collapses, invokes, selects (an option by name inside a combo box or list), focuses or scrolls it into view, with a `setValue` shortcut. `windowAction` minimizes, maximizes, restores, closes, moves and resizes windows. `open` opens a URL, a file or an app by name and can wait for its window. `waitFor` waits in the capsule for an element to appear, go away, be enabled or show a text, for a window, or for the screen to settle, without holding up other calls. `screenInfo` reads the screen size, the pointer and the active window. Screenshots can be JPEG, scaled or a region (about 42 KiB to 10 KiB for a 1280x800 screen). MCP: `capsulate_element`, `capsulate_window`, `capsulate_open`, `capsulate_wait_for`, `capsulate_screen_info`. CLI: `cap element`, `cap window`, `cap open`, `cap wait-for`, `cap screen`, and `cap shot --format --scale --region`. ai-tools: the same five tools.
- The browser fast path: the capsule's own Chrome driven through the page's structure at page speed, on the screen the person watches (`capsule.browser`, the thirteen `capsulate_browser_*` tools, `cap browser`).
- Several steps in one call, stopping at the first that fails, with per-step expectations and a look at the end: `runActions`, `capsulate_run_actions`, `cap actions`.
- A watched pace: `setPace("natural" | "presentation")` glides the pointer and slows typing for a person following along (`capsulate_control` action `pace`, `cap control pace`).
- `CapsulateError.code` gives the machine code of a refused call (`not_found`, `unsupported`, `human_in_control`). The SDK package no longer ships its compiled tests.

## 0.3.0 (2026-10-09)

- Live computer use. A person watches a desktop capsule's screen in any browser while an AI drives it, and either can take turns. SDK: `consoleLink`, `say`, `control`, `takeControl`, `releaseControl`, `handoff` (hands the screen to the person and waits until they hand it back, returning their note), `waitForHandback`, `waitControl`, `revokeConsoleLinks`; `CapsulateError.isHumanInControl`.
- MCP server: `capsulate_console_link`, `capsulate_say`, `capsulate_control`, `capsulate_handoff` and `capsulate_wait_for_handback`, plus the desktop verbs `move`, `scroll`, `drag`, `ui_tree`, `find_element`, `wait_element`, `click_element`, `clipboard`, `windows` and `ocr`. Server instructions for working on a screen a person watches. `CAPSULATE_API_KEY_FILE` keeps the key out of MCP configs.
- CLI: `cap live`, `cap control`, `cap handoff`, `cap say`. `cap login` asks for a key or signs in through the browser (`--web`). Computer use from the terminal: `ui-tree`, `find`, `wait`, `clipboard`, `windows`, `focus`, `ocr`, `trace`, `checkpoint`, `rollback`.
- ai-tools: 23 tools, adding `console_link`, `say`, `handoff` and `control`; the same tools work with the Vercel AI SDK v4 and v5.
- Keys: a bare modifier followed by a key is one chord, so `["ctrl", "v"]` pastes.
- Examples: five runnable programs, each with its time and its cost in credits.
- Fix: `capsules.list()` returns `[]` for a team with no capsules.

## 0.2.0 (2026-09-12)

- SDK: deep computer-use verbs `uiTree`, `findElement`, `waitElement`, `clipboardGet`, `clipboardSet`, `windowList`, `windowFocus`, `ocr`, `trace`; `checkpoint`, `listCheckpoints`, `rollback`; the find-act-verify helpers `findAndClick`, `clickText`, `fillByName`, `locate`, `verify`, `report`; optional `screenshot` and `screenshotDelayMs` on every input verb to get a frame back after the action.
- CLI: `-s/--shot`, `--shot-delay` and `--shot-out` on `click`, `move`, `scroll`, `drag`, `type` and `key`; default size is now `1c2g`.
- MCP server: `click`, `type` and `key` accept `screenshot` and `screenshotDelayMs` and return the frame as image content.
- ai-tools: 19 tools (was 7), adding `screenshot`, `ui_tree`, `find_element`, `click_element`, `type_text`, `press_keys`, `wait_element`, `ocr`, `clipboard`, `checkpoint`, `rollback`, `get_trace`.
- Repository moved to `github.com/capsulatedev/capsulate`; `mcpName` added for the MCP registry.

## 0.1.0 (2026-06-18)

- First public release of `@capsulate/sdk`, `@capsulate/cli`, `@capsulate/mcp` and `@capsulate/ai-tools`.
