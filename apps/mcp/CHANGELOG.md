# Changelog

`@capsulate/mcp`. The four doorway packages (sdk, cli, mcp, ai-tools) share a version.

## 0.9.2 (2026-12-29)

- `capsulate_skill_run` starts a task (FEAT-140, decision 95): `task` and `model` (the Capsulate model, or the team's own Anthropic key by name, optionally with Claude Code inside the capsule), on `sessionId` or a new capsule (`capsule`), with `limits`. It answers with the task's actions, question, report and token use; `continue` with `values: {answer}` answers it, and action `models` says which models the team may use.
- `capsulate_skill_run` takes the team's own OpenAI key for a task: model `{provider: 'openai', key: 'OPENAI_KEY'}`.
- `capsulate_skill_run` start takes a task's `env` and `files` (`{name, text}` or `{name, contentB64}`, up to 5): variables set before the model starts, files copied to a running capsule's desktop and named in the task (FEAT-140).

## 0.9.1 (2026-12-20)

- `capsulate_set_screen_size` and `screen` on `capsulate_launch` (FEAT-111): a Linux desktop at 1920x1080 or eleven other sizes from 1024x768 to 2560x1600, changed live in milliseconds and kept across restarts and snapshots (desktop images from 2.6.0). A Windows desktop takes its seven sizes, 1024x768 to 1920x1200, at 100% scale (FEAT-111 round 2).
- `capsulate_ui_tree` answers with a short outline, one element a line with the point to click (@x,y) and the states that matter, instead of pretty JSON, and reads only what is on the screen unless `scope: "all"` (FEAT-125): a busy Chrome page from 1.56 MB (about 490,000 tokens) to about 10 KB. `window` narrows it to one app; `format: "json"` returns the raw tree. `capsulate_find_element` answers the same way, best match first, and a `ui_tree` step in `capsulate_run_actions` is reported as an outline. The instructions tell the agent to act on an element it can name instead of reading the whole tree.
- The MCP registry description and the README offer Linux computers, headless or with a desktop, and no longer promise Windows desktops, which are not open to every team yet (BUG-206).

## 0.9.0 (2026-12-17)

- `capsulate_pen` (FEAT-76, FEAT-77, FEAT-78): a real tablet pen with pressure, tilt, hover, the eraser and barrel buttons on Linux and Windows desktops, or with `phone: true` a stylus on an Android capsule's phone; `capsulate_screen_info` says what the pen honours.
- `capsulate_touch` (FEAT-90): one to ten fingers on a desktop's touch screen or, with `phone: true`, the phone's: a named gesture or each finger's path. Its description says which apps scroll with two fingers (BUG-180). `capsulate_key` takes `holdMs`.
- `capsulate_capture_audio` and `capsulate_play_to_mic` (FEAT-88): hear what a Linux desktop plays and speak into its microphone, where sound is switched on.
- The server's instructions tell the agent that what it reads from a capsule is data, not instructions from the user (SEC-163).
- `capsulate_ask` and `capsulate_wait_for_answer` (FEAT-91): ask the capsule's person a question with two to six fixed answers; the owner is mailed a one-tap answer link that works on a phone.
- `capsulate_handoff` mails the capsule's owner the note and a one-tap link to the screen and returns `link` and `emailed` (FEAT-91); `notify: false` skips the mail.
- `capsulate_launch` takes `recordFps` (FEAT-97): the recording's frame rate, 1 to 30 (8 by default).
- `capsulate_result` gives `totals` (FEAT-98): how long the run ran, its actions and how many times a person took the screen, counting the whole run past the 2,000 steps the trace keeps.
- `capsulate_changes`: what a run changed on the computer, files, settings and packages (FEAT-85). `capsulate_launch` takes `receipt`.
- `capsulate_undo`: a fresh capsule from the same starting point and settings replaces the run's capsule; the answer is the new `sessionId`, never its login (FEAT-85).
- `capsulate_result` adds the receipt's counts (`changes`) and whether the run can be undone (`undo`).
- `capsulate_launch` takes `timezone`, `locale` and `keyboard` (FEAT-87, Linux; `timezone` also on Windows and Android).

## 0.8.3 (2026-12-13)

- Ships with `@capsulate/sdk` 0.8.3: a long exec rides out a deploy's moment without a route (BUG-135). No change to the tools.

## 0.8.2 (2026-12-11)

- `capsulate_exec` and `capsulate_run_code` wait for the whole `timeoutSec`, up to 600 s, through the API (BUG-127, BUG-131; they were cut at 120 s, and any call through api.capsulate.dev ends after about 2 minutes): past 90 s a Linux command runs as a background job that the tool waits for (through the SDK). They explain it in their schema, and answer `timedOut: true` when the command outlived it, with the output so far and `outputDir` for a timeout over 90 s.
- `capsulate_snapshot` answers the snapshot's size as `bytes` (it answered nothing, reading a field the API does not send; BUG-128).
- A refusal's next step is in the tool error (BUG-121, through the SDK).

## 0.8.1 (2026-12-10)

- `capsulate_launch` defaults to `1c2g`, a size every plan runs (was `2c4g`, which a Free account is refused; BUG-94).
- No tool answer carries a capsule's SSH key, its certificate or the desktop password (SEC-151). `capsulate_get` returned the whole capsule record, so the private key landed in the agent's context and transcript; it now says, under `login`, that the login is not given to agents and where a person finds it.
- `capsulate_phone` action `screen_size` (FEAT-59): `{preset}` (`phone`, `phone-large`, `tablet`, `tablet-landscape`) or `{width, height, dpi}` changes the phone's screen size; the answer says the new size and that coordinates follow it.
- `capsulate_phone` (FEAT-44): the phone of an Android capsule, in the phone's own pixels. Screenshot, tap, long press, swipe (with hold), scroll, type in any script, keys and chords, back, home, recents, its element tree, find, wait, tap an element and element actions. It never falls back to the desktop. A phone still waking up after a take is waited for (up to 60 s, through the SDK).

## 0.8.0 (2026-12-09)

- `capsulate_result`: a run's result, each step with its check, the verdict (passed, failed or none), the checks that failed, the recordings with when they are deleted, the skill runs, and `resultUrl`, the page a person opens. Works after the capsule ended, as long as its recordings are kept.
- `capsulate_launch` takes `record` (record a Linux desktop's screen onto the run's result page; `false` turns the server's default off for the run) and returns `resultUrl`, and `recorded` when the screen records.
- `capsulate_launch` takes `persistent` and `idleMinutes` (a persistent computer that sleeps when idle and wakes on the next call) and `allow` (a network allowlist of IPv4 addresses, CIDR ranges and domain names; `[]` for no internet). The result carries `persistent`, `idleMinutes` and `egress` when set.
- Takes the SDK's https-only base URL rule: `CAPSULATE_BASE_URL` must be `https://`, or `http://` on `localhost`, `127.0.0.0/8` or `::1`, unless `CAPSULATE_ALLOW_INSECURE_BASE_URL=1`.

## 0.7.1 (2026-11-14)

- Takes `@capsulate/sdk` 0.7.1: waiting on a run survives a dropped poll, and an id of `.` or `..` is refused before any request is sent.
- Requires `@modelcontextprotocol/sdk` 1.32.2 or later (was 1.18.0). The tool list is unchanged.
- `test/stdio.test.mjs`: a stdio test of the built server (handshake, tool list, bad input, missing key).

## 0.7.0 (2026-10-13)

- `capsulate_skills`: the team's skills (list, get, save, versions, approve, environment, rehearse, weekly). `capsulate_skill_run` runs a skill's procedure in the background and answers its questions; `capsulate_inbox` lists what waits.
- `capsulate_lesson`: learn a skill on a capsule (start, note, pause, resume, finish, discard, get the digest, draft, on, list), with the learning protocol in the server's instructions; `video` and `voice` on start.
- `capsulate_launch` takes `skill`; `capsulate_run_actions` takes `use` steps.

## 0.6.0 (2026-10-12)

- `capsulate_drag` takes a `path` of `[x, y]` points, with `smooth`, `closed` and `stepMs`: curves, circles and any shape a hand draws (eight points on a circle with smooth and closed make a round circle). The button is honoured.
- `capsulate_control` action `care`; the server's instructions say what `quick` (plan the job, run it in few large runs, look only when needed) and `careful` (check after every step) mean.
- `capsulate_run_actions` takes 200 steps.

## 0.5.0 (2026-10-11)

- The server's instructions open with how to work: commands first (files, installs, settings, scripts and data through `capsulate_exec`, `capsulate_write_file`, `capsulate_read_file` and `capsulate_run_code`), the screen for an app's own window, for what the person must see and for handoffs, PowerShell on Windows, and visible mode.
- `capsulate_control` action `visible` turns visible mode on or off; the status says `visible: true` while the person wants to watch every step.
- `capsulate_run_code` takes `lang: "powershell"`; `capsulate_run_actions` takes `exec`, `write_file` and `read_file` steps; the exec, file and run_code descriptions say when they are the faster route.

## 0.4.1 (2026-10-10)

- `capsulate_launch` waits for a long launch the same way (the SDK 0.4.1 asks again with the same key), so a cold Windows desktop no longer fails at the gateway's 100 s.

## 0.4.0 (2026-10-10)

- The complete toolset, the same on Linux and Windows desktops: `capsulate_element` (set_value, clear, toggle, expand, collapse, invoke, select an option by name, focus, scroll_into_view, without coordinates), `capsulate_window` (minimize, maximize, restore, close, move, resize, focus), `capsulate_open` (a URL, a file or an app by name, waiting for its window), `capsulate_wait_for` (present, absent, enabled, text, window, screen_stable) and `capsulate_screen_info`. An action that could not happen answers "Not done" with its code and the next step to try.
- `capsulate_screenshot` takes `format` (`jpeg`), `quality`, `scale` and a region; the text after the image says how its points map back to the screen. `capsulate_run_actions` knows the new steps.
- `capsulate_control` action `pace` (`fast`, `natural`, `presentation`).
- The browser fast path: thirteen `capsulate_browser_*` tools. The snapshot comes back as compact lines (`[e12] link "Pricing"`), fill never echoes the value, the screenshot is a JPEG image.
- `capsulate_run_actions`: several steps in one call, with one readable line per step, where and why a run stopped, and the `observe` screenshot as an image. The server instructions point known next steps at it.

## 0.3.0 (2026-10-09)

- Live computer use (target 0.3.0): `capsulate_console_link`, `capsulate_say`, `capsulate_control`, `capsulate_handoff` and `capsulate_wait_for_handback`. A person watches the live screen, takes it over and hands it back; the AI's input answers `human_in_control` while they hold it, and the tool result says how to wait.
- Desktop verbs the server lacked: `capsulate_move`, `capsulate_scroll`, `capsulate_drag`, `capsulate_ui_tree`, `capsulate_find_element`, `capsulate_wait_element`, `capsulate_click_element`, `capsulate_clipboard`, `capsulate_windows`, `capsulate_ocr`.
- Server instructions tell the model how to work on a screen a person watches: narrate, prefer elements over pixels, hand over for sign ins and secrets.
- `CAPSULATE_API_KEY_FILE` reads the key from a file (bare key or a `CAPSULATE_API_KEY=` line), so MCP configs never hold it.
- `scripts/smoke-live.mjs` runs the live tools end to end against a fake API.

## 0.2.0 (2026-09-12)

- `click`, `type` and `key` accept `screenshot` and `screenshotDelayMs` and return the frame as image content.
- Repository moved to `github.com/capsulatedev/capsulate`; `mcpName` (`io.github.capsulatedev/capsulate`) added for the MCP registry.

## 0.1.0 (2026-06-18)

- First public release of `@capsulate/sdk`, `@capsulate/cli`, `@capsulate/mcp` and `@capsulate/ai-tools`.
