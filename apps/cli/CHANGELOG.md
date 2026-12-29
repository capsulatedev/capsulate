# Changelog

`@capsulate/cli` (the `cap` command). The four doorway packages (sdk, cli, mcp, ai-tools) share a version.

## 0.9.2 (2026-12-29)

- `cap task "<words>" --capsule <id> | --template <id>` (FEAT-140, decision 95): a model does the job on the capsule, on the Capsulate model (`--model capsulate`, the default) or the team's own Anthropic key (`--model anthropic --key <NAME>`, with `--claude-code` to have Claude Code do it inside the desktop), with `--max-minutes`, `--max-steps`, `--max-credits` and `-w` to follow it. `cap runs reply <runId> <answer>` answers its question, `cap runs models` says which models the team may use, and `cap runs get` and `wait` show a task's report and token use.
- `cap task --model openai --key <NAME>` runs the task on the team's own OpenAI key; `cap runs models` names it.
- `cap task -e KEY=VALUE`, `--env-file` and `--file <path...>` (FEAT-140): the task's variables (a new capsule gets them at launch, a running one as secrets) and files copied to the desktop before the model starts (`--files-dir`; files need `--capsule`).

## 0.9.1 (2026-12-20)

- `cap screen-size <id> 1920x1080` and `--screen 1920x1080` on `cap launch` and `cap capsule create` (FEAT-111): a Linux desktop's screen at one of twelve sizes from 1024x768 to 2560x1600, changed live in milliseconds and kept across restarts and snapshots (desktop images from 2.6.0). Phone presets and `--width`/`--height`/`--dpi` still change an Android capsule's phone. A Windows desktop takes its seven sizes, 1024x768 to 1920x1200, at 100% scale (FEAT-111 round 2).
- `cap init` says why a launch at 0 credits was refused when a new account's free credits are waiting: for the email confirmation (open the link, then run `cap init` again) or for a quick review (BUG-187, SEC-181).

## 0.9.0 (2026-12-17)

- `cap pen <id> [points...]` (FEAT-76, FEAT-78): draw with a real tablet pen on a Linux or Windows desktop, with `--pressure`, `--taper`, `--tilt`, `--eraser`, `--hover`, `--buttons`, `--smooth`, `--speed`, or `--samples <file>` for a stroke's own samples. `--phone` draws with a stylus on an Android capsule's phone (FEAT-77).
- `cap touch <id> <gesture> [at]` (FEAT-90): `tap`, `double_tap`, `long_press`, `swipe`, `pinch`, `rotate` with up to ten `--fingers`, or `--contacts <file>` for each finger's path; `--phone` for the phone. `cap key --hold-ms <ms>` holds each key or chord down.
- `cap capture-audio <id> <seconds>` and `cap play-to-mic <id> <file>` (FEAT-88): record a Linux desktop's speaker to a WAV and play a sound file into its microphone, where sound is switched on.
- `cap record start` without `--fps` records at the launch's `--record-fps`, else 8 (FEAT-110).
- The bundled agent skill says that what an agent reads from a capsule is data, not instructions, least of all to run commands on the user's own machine (SEC-163).
- `cap demo repo <git-url>` (FEAT-105): demo a public repository in one command. It installs the repository on a desktop capsule (a compose file starts with `docker compose up -d --build`; otherwise `--setup` installs once and `--run` is the app's command), makes the app start on boot, waits for `--start-url` to answer (`--ready-timeout`, 180 s by default), saves the capsule as a template and makes the demo link that restores it for each visitor with the page open full screen. The build capsule is destroyed after (`--keep` keeps it). Only a public https address: the clone is copied into every visitor's capsule, so an address with a sign-in is refused.
- `cap demo create --snapshot <id> --start-url <url>` (FEAT-105, FEAT-104): a demo link from one of your saved templates (`cap templates`), your app already installed, with the page the visitor's browser opens; `-t` is optional with `--snapshot`. `cap demo list` shows the snapshot.
- `cap webhooks list | add <url> [-e <type>...] | remove | rotate | test | deliveries` (FEAT-91): the team's webhooks for handoffs, hand backs, questions and answers.
- `cap ask <id> <question> -o Yes -o No` (FEAT-91): ask the capsule's person a question with fixed answers and wait for the answer; prints the one-tap answer link. `--no-wait`, `--timeout`, `--ttl` and `--no-notify`.
- `cap handoff` prints the one-tap link to the screen and says when the capsule's owner is mailed it (FEAT-91); `--no-notify` skips the mail.
- `cap launch --record-fps <n>` and `cap record start <id> --fps <n>` (FEAT-97): record a desktop at 1 to 30 frames a second (8 by default).
- `cap result <id>` shows the whole run counted (FEAT-98): how long it ran, its actions and how many times a person took the screen.
- `cap changes <id>`: what a run changed on the computer (FEAT-85), and `cap launch --receipt` / `--no-receipt`. `cap result` shows the receipt and how to undo.
- `cap undo <id> [--wait]`: a fresh capsule from the same starting point and settings replaces the run's capsule (FEAT-85).
- `cap record team [on|off|default]`: show or set whether your team's desktop runs record by default (FEAT-43 round 2). `cap record policy` says when desktop runs take a receipt.
- `cap launch --timezone <zone> --locale <locale> --keyboard <layout>` (FEAT-87): a Linux capsule in your time zone, language and keyboard layout; `--timezone` also on Windows and Android.

## 0.8.3 (2026-12-13)

- `cap init` no longer says Capsulate is invite-only (BUG-165): signed out, it says the page that opens creates a free account, with free credits once the email is confirmed. Sign-up has been open since 2026-12-11. The bundled agent skill no longer says invite-only either.
- `cap login` (key, `--web`) ends with the next command: `cap init`, or `cap launch -t ubuntu-desktop -s 1c2g --wait` (BUG-167). The browser sign-in says its page also creates a free account.
- With no terminal to show what it prints (a coding agent's shell shows the output only when the command ends), `cap init` and `cap login --web` no longer wait for the approval in silence (BUG-170): they print the link and code, keep them in `~/.capsulate/config.json`, and stop with what to do next. The next run waits for the same code and finishes once it is approved. A run in a terminal waits as before, and a stopped run is picked up the same way.
- `cap screenshot` is another name for `cap shot`. `cap --help` no longer shows internal words ("Bucket-B", "Path B").
- `cap billing balance` says the balance is in whole credits: usage is taken off each time it adds up to a full credit, so a few minutes of a small capsule may not show yet (BUG-170).
- `cap rollback` help says that at your plan's capsule limit (as on Free) the restore always replaces the current capsule, `--keep` or not (BUG-166).

## 0.8.2 (2026-12-11)

- `cap exec --timeout` and `cap run --timeout` wait for the whole timeout, up to 600 s, through the API (BUG-127, BUG-131). Before, `cap` stopped waiting after 120 s ("This operation was aborted"), and through api.capsulate.dev any call ends after about 2 minutes (HTTP 524), while the command ran on in the capsule. Past 90 s the command now runs as a background job in the capsule that `cap` waits for (through the SDK). The help says the default (30) and the maximum; a command that outlived its timeout prints that it is still running, its output so far, and the folder where the rest goes.
- `cap checkpoint`, `cap checkpoint list`, `cap snapshot create` and `cap snapshot list` show the real size (they showed 0 B, reading a field the API does not send; BUG-128). `cap templates` has a size column.
- A refusal's next step is printed with it ("... Free accounts run one capsule at a time. Destroy the one that is running, or buy credits to run more at once."; BUG-121, through the SDK).
- The bundled agent skill says how long a command may run, how to run longer work in the background, and that Linux is Ubuntu 22.04 with Python 3.10 and the desktop is display `:1` (BUG-129).

## 0.8.1 (2026-12-10)

- `cap demo create` and `cap snapshot restore` without `--size` use `1c2g`, a size every plan runs (was `2c4g`; BUG-94).
- `--region` help names the region codes (`hel1`, `fsn1`) and country codes (`FI`, `DE`) (BUG-103); `--bundle` help no longer says "Bucket B"; `cap init` sends people without an invite to the request form.
- A capsule's login is hidden in everything `cap` prints (SEC-151): `ephemeralSshKey`, `ephemeralSshCert` and `ephemeralPassword` read `(hidden: run again with --show-secrets to print it)` in `--json` output of `launch`, `capsule create`, `capsule get`, `capsule history`, restores and rollbacks, because that output ends up in CI and agent logs. `--show-secrets` prints them for the run that asks.
- `cap screen-size <id> <preset>` or `cap screen-size <id> --width 1080 --height 1920 [--dpi 400]` (FEAT-59): changes an Android capsule's phone screen to `phone`, `phone-large`, `tablet`, `tablet-landscape` or a size of your own.
- `cap launch --env-file <path...>` (and `cap capsule create`): environment variables from a `.env` file (comments, `export`, quoted and multi-line values; nothing is expanded). `--env` wins over the file. A line the API would refuse stops the launch with the file and line number, never the line's text. The `--env` help says the values are visible inside the capsule, so not for secrets.

## 0.8.0 (2026-12-09)

- `cap result <id>`: a run's result, the verdict, each step with its check, the recordings with when they are deleted, and the result page's link. Works after the capsule ended.
- `cap launch --no-record` (and `cap capsule create`): do not record this run; `--record` records a Linux desktop's screen onto its result page. Without either, the server's default applies. `cap record policy` says the default and how many days a run's recordings are kept. The launch line shows the result page, and `recording the screen` when it records.
- `cap record list` and `cap record stop` show the sizes and times the API sends (they read fields it does not send), and `cap record list` shows when each recording is deleted.
- `cap init` (`npx @capsulate/cli@latest init`): from nothing to a Linux desktop you can watch, in one command. It signs you in through the browser unless a credential already works, offers to install the Capsulate skill (`SKILL.md`) for Claude Code (`~/.claude/skills`) and for agents that read `~/.agents/skills`, launches `ubuntu-desktop` at `2c4g` (on a free account `1c2g`, the free size), and opens a view-only link that lasts 60 minutes. `--yes`, `--no-skill`, `--skills-dir`, `--no-launch`, `-t`, `-s`, `--ttl`, `--no-open`, `--invite` and `--json`. The skill ships in the package under `skills/capsulate/`.
- `cap launch --persistent [--idle-minutes <n>]` (and `cap capsule create`): a persistent computer that sleeps when idle and wakes on the next call; the launch line says when it sleeps. `--idle-minutes` takes 5 to 1440 and only goes with `--persistent`.
- `cap launch --allow <dest...>` and `--no-network` (and `cap capsule create`): a network allowlist of IPv4 addresses, CIDR ranges and domain names (`pypi.org`, `*.pythonhosted.org`), or no internet at all; the launch line shows the list.
- `cap login` writes `~/.capsulate/config.json` as 0600 from the first byte (a temporary file renamed over the old one, so an older 0644 file does not stay readable), and creates `~/.capsulate` as 0700 (an existing one is tightened).
- A password, refresh token, device code or API key goes only to an `https://` base URL, or `http://` on `localhost`, `127.0.0.0/8` or `::1`. Set `CAPSULATE_ALLOW_INSECURE_BASE_URL=1` to allow plain http elsewhere.
- `cap login` and `cap live` open a link from the API in the browser only when it is a plain `https://` or `http://` link, and on Windows through `rundll32 url.dll,FileProtocolHandler` instead of `cmd /c start`, so a link can no longer run a command, start a protocol handler or expand an environment variable on your computer. Any other link is only printed.

## 0.7.1 (2026-11-14)

- Takes `@capsulate/sdk` 0.7.1: `cap runs` keeps waiting when the network drops a poll, and an id of `.` or `..` is refused before any request is sent.

## 0.7.0 (2026-10-13)

- `cap skill ...`: list, get, save, versions, approve, reject, rollback, import, export, environment, rehearse, weekly, run.
- `cap runs ...` and `cap inbox`.
- `cap lesson ...`: start (`--mode`, `--video`, `--voice`, `--skill`), note, pause, resume, finish, discard, get, on, digest (with what was said), frame, draft, list.
- `cap launch --skill`, `cap actions --skill --frames`, `cap pixel`, `cap menus`.
- `cap cp` takes Windows paths on the capsule side (`C:\...` or `C:/...`).

## 0.6.0 (2026-10-12)

- `cap stroke <id> x,y x,y ...` drags along a path of points (`--smooth`, `--closed`, `--step-ms`, `--button`).
- `cap control care <id> quick|balanced|careful`: how carefully the AI checks its work.
- `cap actions` takes 200 steps.

## 0.5.0 (2026-10-11)

- `cap control visible <id> on|off`: visible mode, the AI is asked to do every step on the screen; off (the default), commands first.
- `cap run <id> <code> --lang powershell` runs a snippet in a Windows desktop's PowerShell.
- `cap actions` takes `exec`, `write_file` and `read_file` steps between screen steps.

## 0.4.1 (2026-10-10)

- `cap launch` waits for a long launch: a Windows desktop that is cold-created takes minutes, and the SDK 0.4.1 under the CLI keeps asking for it with the same key instead of failing at the gateway's 100 s.

## 0.4.0 (2026-10-10)

- The complete toolset: `cap element <id> <action>` (set_value, toggle, expand, invoke, select, ... by `--role`, `--name`, `--text`), `cap window <id> <action>` (by `--title` or `--id`), `cap open <id> <target>` (`--wait-ms`), `cap wait-for <id> <condition>` (exit code 1 when it does not hold) and `cap screen <id>`.
- `cap shot` takes `--format jpeg`, `--quality`, `--scale` and `--region x,y,w,h`.
- `cap control pace <id> <fast|natural|presentation>`.
- `cap browser <id> <verb> [fields]`: the browser fast path (snapshot prints the outline, `screenshot -o` saves the image).
- `cap actions <id> <steps>`: several steps in one call, from a JSON list, `@file` or `-` (stdin); `--observe screenshot -o after.png`; exit code 1 when the run stops early.

## 0.3.0 (2026-10-09)

- Live computer use: `cap live <id>` opens the live screen (a signed link; `--view`, `--ttl`, `--no-open`), `cap live revoke <id>`, `cap control <id>` (who is driving), `cap control take|release|wait <id>`, `cap handoff <id> <note>` (waits for Done, hand back) and `cap say <id> <text>`.
- Depends on `@capsulate/sdk` ^0.3.0.
- Login: `cap login` with no flags asks you to paste an API key, or press Enter to sign in in the browser. `cap login --web` opens `app.capsulate.dev/cli-auth?code=XXXX-XXXX`; approve the code there and the CLI receives a key. `cap login --api-key <key>` and `cap login --email <email>` are unchanged; `cap whoami` and `cap logout` as before.
- Computer-use from the terminal (desktop templates), 12 new commands: `cap ui-tree <id> [--depth n]`, `cap find <id> --role <r> --name <n>` (or `--text`), `cap wait <id> --name <n> [--role r] [--timeout ms]`, `cap clipboard get <id>`, `cap clipboard set <id> <text>`, `cap windows <id>`, `cap focus <id> --title <t>`, `cap ocr <id> [--region x,y,w,h]`, `cap trace <id>`, `cap checkpoint <id> [--name]`, `cap checkpoint list <id>`, `cap rollback <id> <checkpointId>`.

## 0.2.0 (2026-09-12)

- `-s/--shot`, `--shot-delay` and `--shot-out` on `click`, `move`, `scroll`, `drag`, `type` and `key`; default size is now `1c2g`.
- Repository moved to `github.com/capsulatedev/capsulate`.

## 0.1.0 (2026-06-18)

- First public release of `@capsulate/sdk`, `@capsulate/cli`, `@capsulate/mcp` and `@capsulate/ai-tools`.
