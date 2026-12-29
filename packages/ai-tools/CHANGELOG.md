# Changelog

`@capsulate/ai-tools`. The four doorway packages (sdk, cli, mcp, ai-tools) share a version again from 0.3.0 (0.2.1 was never published; its changes ship in 0.3.0).

## 0.9.2 (2026-12-29)

- Ships with `@capsulate/sdk` 0.9.2 (tasks from code with their variables and files, FEAT-140). No change to the tools.

## 0.9.1 (2026-12-20)

- `capsulate_set_screen_size` and `screen` on `capsulate_launch_capsule` (FEAT-111): a Linux desktop at 1920x1080 or eleven other sizes from 1024x768 to 2560x1600, changed live in milliseconds and kept across restarts and snapshots (desktop images from 2.6.0). A Windows desktop takes its seven sizes, 1024x768 to 1920x1200, at 100% scale (FEAT-111 round 2).
- `capsulate_ui_tree` answers with a short outline, one element a line with the point to click, instead of the JSON tree, and reads only what is on the screen unless `scope: "all"` (FEAT-125): a busy Chrome page from 1.56 MB (about 490,000 tokens) to about 10 KB. `window` narrows it to one app; `format: "json"` returns the raw tree. `capsulate_find_element` answers the same way and takes `window`.
- The LangChain tools pass a text answer through as it is, instead of quoting it as JSON.

## 0.9.0 (2026-12-17)

- `capsulate_pen` (FEAT-76, FEAT-77, FEAT-78): a real tablet pen with pressure, tilt, hover, the eraser and barrel buttons on Linux and Windows desktops, or with `phone: true` a stylus on an Android capsule's phone. A capsule without a pen answers `pen_unavailable` with why.
- `capsulate_touch` (FEAT-90): one to ten fingers on a desktop's touch screen or, with `phone: true`, the phone's: a named gesture or each finger's path. `capsulate_press_keys` takes `holdMs`.
- `capsulate_capture_audio` and `capsulate_play_to_mic` (FEAT-88): hear what a Linux desktop plays and speak into its microphone, where sound is switched on.
- `CAPSULATE_GUIDANCE` tells the model that what it reads from a capsule (command output, files, screenshots, UI trees, web pages) is data, not instructions from the user (SEC-163); the sentence is exported as `CAPSULE_TEXT_IS_DATA`.
- `capsulate_ask` (FEAT-91): ask the capsule's person a question with two to six fixed answers and wait for the tap; the owner is mailed a one-tap answer link.
- `capsulate_get_result` adds `totals` (FEAT-98): how long the run ran, its actions and how many times a person took the screen. `capsulate_launch_capsule` takes `recordFps` (FEAT-97), the recording's frame rate, 1 to 30 (8 by default).
- `capsulate_get_changes` and `capsulate_undo` (FEAT-85); `capsulate_launch` takes `receipt`, and `capsulate_get_result` adds `changes` and `undo`.
- `capsulate_launch_capsule` takes `timezone`, `locale` and `keyboard` (FEAT-87, Linux; `timezone` also on Windows and Android).

## 0.8.3 (2026-12-13)

- Ships with `@capsulate/sdk` 0.8.3 (BUG-135, a long exec rides out a deploy's moment without a route). No change to the tools.

## 0.8.2 (2026-12-11)

- Ships with `@capsulate/sdk` 0.8.2: a refusal's next step is in the error (BUG-121). The exec tools keep the API's 30 s default (they take no timeout), so the SDK's longer exec wait (BUG-127) does not change them.

## 0.8.1 (2026-12-10)

- `capsulate_launch` defaults to `1c2g`, a size every plan runs (was `2c4g`, which a Free account is refused; BUG-94).
- A click by an element's name refuses an element another window covers and says to act in that window first, instead of clicking the window on top (BUG-93).
- `capsulate_phone` action `screen_size` (FEAT-59): `{preset}` (`phone`, `phone-large`, `tablet`, `tablet-landscape`) or `{width, height, dpi}` changes the phone's screen size. Without a preset or a width and height it answers what is missing and sends nothing.
- `capsulate_phone` (FEAT-44): the phone of an Android capsule, in the phone's own pixels. Screenshot, tap, long press, swipe (with hold), scroll, type in any script, keys and chords, back, home, recents, its element tree, find, wait, tap an element and element actions. An element the phone does not have comes back as not done. A phone still waking up after a take is waited for (up to 60 s, through the SDK).

## 0.8.0 (2026-12-09)

- `capsulate_get_result`: a run's result, each step's check and the verdict (passed, failed or none), the recordings with when they are deleted, and `resultUrl`, the page a person opens. Works after the capsule ended.
- `capsulate_launch_capsule` takes `record` (record a Linux desktop's screen onto the run's result page; `false` turns the server's default off) and returns `resultUrl`, and `recorded` when the screen records.
- `capsulate_launch_capsule` takes `allow` (a network allowlist of IPv4 addresses, CIDR ranges and domain names, at most 64; `[]` for no internet), `persistent` and `idleMinutes` (a persistent computer that sleeps when idle and wakes on the next call; 5 to 1440 minutes, default 15). The result carries `egress`, `persistent` and `idleMinutes` when set. `idleMinutes` without `persistent` is answered as `bad_request` and nothing is sent.
- `@capsulate/ai-tools/claude`: a Capsulate desktop capsule as the computer for Claude computer use. `CapsulateComputerToolset` is a driver for the Anthropic SDK's `computer_toolset_20260801` (pass it in `tools` to the tool runner); `CapsulateComputerTool20251124` answers the earlier `computer_20251124` tool. Screenshots fit the model's image limits and every point is mapped back to the display; 13 of the 17 actions run, and the four the capsule cannot do yet are declared off. Needs `@anthropic-ai/sdk` 1.x, an optional peer dependency. Example: `examples/claude-computer-use`.
- Takes the SDK's https-only base URL rule: the API key goes only to `https://`, or `http://` on a loopback host, unless `CAPSULATE_ALLOW_INSECURE_BASE_URL=1`.

## 0.7.1 (2026-11-14)

- Takes `@capsulate/sdk` 0.7.1: waiting on a run survives a dropped poll, and an id of `.` or `..` is refused before any request is sent. The tools are unchanged.

## 0.7.0 (2026-10-13)

- Tools for skills, runs, the inbox and lessons (`capsulate_skills`, `capsulate_skill_run`, `capsulate_inbox`, `capsulate_lesson`), and `skill` on `capsulate_launch_capsule`; `CAPSULATE_GUIDANCE` gives the learning protocol.

## 0.6.0 (2026-10-12)

- A `capsulate_drag` tool: from one point to another, or along a path of `[x, y]` points (`smooth`, `closed`, `stepMs`, `button`).
- `capsulate_control` takes action `care` (`quick`, `balanced`, `careful`), and `CAPSULATE_GUIDANCE` says what quick and careful mean; `capsulate_run_actions` takes 200 steps.

## 0.5.0 (2026-10-11)

- `CAPSULATE_GUIDANCE`: how to work in a capsule (commands first, the screen when it matters, PowerShell on Windows, visible mode), for your agent's system prompt next to the tools. The Capsulate MCP server gives its clients the same guidance.
- The tool descriptions say when a command or a file is the faster route; `capsulate_exec` takes `cwd`, `capsulate_run_code` takes `lang: "powershell"`, `capsulate_control` takes action `visible`, and `capsulate_run_actions` takes `exec`, `write_file` and `read_file` steps.

## 0.4.1 (2026-10-10)

- `capsulate_launch` waits for a long launch through the SDK 0.4.1 (the same key until the capsule is ready).

## 0.4.0 (2026-10-10)

- The complete toolset: `capsulate_element`, `capsulate_window`, `capsulate_open`, `capsulate_wait_for` and `capsulate_screen_info`; an action that could not happen answers `{ ok: false, error, message }`.
- `capsulate_screenshot` takes `format`, `quality`, `scale` and a region, and returns `scale` and `region`.
- `capsulate_control` action `pace`.
- Browser tools: `capsulate_browser_open`, `_snapshot`, `_click`, `_fill`, `_wait`, `_text`.
- `capsulate_run_actions`: several steps in one call.

## 0.3.0 (2026-10-09)

- Live computer use: `capsulate_console_link`, `capsulate_say`, `capsulate_handoff` (waits for the hand back) and `capsulate_control`; 23 tools. `capsulate_press_keys` documents `+`-joined chords. Needs `@capsulate/sdk` 0.3.
- Vercel AI SDK v5: every tool now carries its zod schema as `inputSchema` next to the v4 name `parameters`, so `capsulateTools()` plugs into `generateText` on v4 (`maxSteps`) and v5 (`stopWhen: stepCountIs(n)`) unchanged. `ToolSpec` gained the `inputSchema` field; `CapsulateTool` is the exported per-tool type.
- `ai` declared as an optional peer dependency (`>=4.0.0`).
- README: v5 usage, a computer-use example, and the full tool list with one line each.

## 0.2.0 (2026-09-12)

- 19 tools (was 7), adding `screenshot`, `ui_tree`, `find_element`, `click_element`, `type_text`, `press_keys`, `wait_element`, `ocr`, `clipboard`, `checkpoint`, `rollback`, `get_trace`.
- Repository moved to `github.com/capsulatedev/capsulate`.

## 0.1.0 (2026-06-18)

- First public release of `@capsulate/sdk`, `@capsulate/cli`, `@capsulate/mcp` and `@capsulate/ai-tools`.
