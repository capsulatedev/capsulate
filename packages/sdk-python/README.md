# capsulate (Python)

The official Python SDK for [Capsulate](https://capsulate.dev): isolated cloud computers for AI agents and developers.
Each capsule is its own virtual machine (headless Linux, a Linux desktop, or an Android phone in early access after a
first purchase) that starts from a warm pool: a headless one answers its first command in under half a second at the
median (December 2026), a Linux desktop in just over a second. Run commands, read and write files, drive the desktop,
a browser and a phone, hand the screen to a person, save and roll back its state, learn a job once as a skill and run
it again.

It has the calls of the TypeScript SDK (`@capsulate/sdk`), a blocking client and an asyncio client with the same
methods, and typed answers generated from the API's OpenAPI document. Python 3.9 or newer; one dependency, `httpx`.

```bash
pip install capsulate
export CAPSULATE_API_KEY=cap_live_...   # Dashboard, Settings, API keys
```

## Quickstart

```python
from capsulate import Capsulate

cap = Capsulate()   # CAPSULATE_API_KEY from the environment

with cap.capsules.launch("ubuntu-22.04-headless", size="1c2g") as box:   # destroyed at the end of the block
    print(box.exec(["python3", "-c", "print(40 + 2)"])["stdout"])          # "42\n"
    box.write_file("/workspace/app.py", "print('hi from the capsule')\n")
    print(box.run("python3 /workspace/app.py")["stdout"])

    # A longer command: timeout_sec up to 600 (default 30). The call waits for all of it.
    out = box.exec(["python3", "train.py"], timeout_sec=300)
```

The same with asyncio: `AsyncCapsulate`, and `await` each call.

```python
import asyncio
from capsulate import AsyncCapsulate

async def main():
    async with AsyncCapsulate() as cap:
        async with await cap.capsules.launch("ubuntu-22.04-headless") as box:
            print((await box.run("uname -a"))["stdout"])

asyncio.run(main())
```

## Long commands

One call through api.capsulate.dev ends after about 2 minutes. A Linux command with a `timeout_sec` above 90 therefore
runs as a background job in the capsule: one short call starts it with its output going to files, calls of at most a
minute each wait for it inside the capsule, then its output is read and its files removed. You get the same answer as
a short command. A wait that a network drop or a deploy interrupts is asked again. Past `timeout_sec` the answer has
`timedOut: True`, `exitCode` -1, the output so far and `outputDir`, where the command goes on writing. A Windows
program (PowerShell, a `.exe`) always takes one call, so keep it under 2 minutes or start it in the background.

## What a capsule can do

`cap.capsules.launch(...)` and `create(...)` return a `Capsule`; `cap.capsules.attach(id)` gives one for a capsule you
know the id of.

| | |
|---|---|
| Commands and files | `exec(argv)`, `run(code, lang="python")`, `read_text`, `read_bytes`, `read_file`, `write_file(path, str_or_bytes, mode="0755")`, `set_env` |
| The screen | `screenshot`, `screenshot_bytes`, `click`, `move`, `scroll`, `drag`, `stroke`, `pen`, `touch`, `type`, `key("ctrl+l", "Return", hold_ms=...)`, `capture_audio`, `play_to_mic` |
| Deep computer use | `ui_tree`, `find_element`, `wait_element`, `element_action`, `set_value`, `window_action`, `windows`, `focus_window`, `menus`, `ocr`, `pixel`, `clipboard`, `set_clipboard`, `open`, `wait_for`, `screen_info`, `set_screen_size` |
| Find, act, verify | `locate(selector, wait_ms=...)`, `find_and_click`, `click_text("Save")`, `fill_by_name("Search", "cats")`, `verify(selector)`, `run_actions(steps)` |
| Its browser | `box.browser.open`, `navigate`, `snapshot(interactive=True)`, `click(ref="e5")`, `fill`, `select`, `press`, `scroll`, `wait`, `text`, `eval`, `screenshot`, `tabs` |
| Its phone (Android) | `box.phone.tap`, `long_press`, `swipe`, `stroke`, `type`, `key`, `back`, `home`, `recents`, `ui_tree`, `find_element`, `tap_element`, `screenshot`, `set_screen` |
| With a person | `handoff("Please sign in, then hand it back")` waits for the handback and returns their note; `ask("Ship it?", ["Ship", "Wait"])` waits for the tap; `control`, `take_control`, `release_control`, `say`, `set_pace`, `set_visible`, `console_link(mode="control")` |
| Proof and undo | `trace`, `result` (and `box.result_url`), `changes`, `report(artifacts=[...])`, `undo()` (a fresh capsule from the same start) |
| State | `checkpoint(name)`, `rollback(checkpoint_id)`, `snapshot`, `snapshots`, `delete_snapshot`, then `cap.capsules.launch(snapshot=id)` |
| Recordings | `start_recording(fps=...)`, `stop_recording`, `recording_status`, `recordings`, `download_recording(id)` (bytes) |
| Sharing and ports | `share([{"email": ..., "permission": "view"}])`, `guests`, `spectate`, `forward_port(8080)`, `remove_port` |
| Volumes | `volumes`, `attach_volume(id, mount_path="/data")`, `detach_volume` |
| Lifecycle | `refresh`, `wait_until_active`, `suspend`, `resume`, `destroy`, `usage` |

Every input verb takes `screenshot=True` (and `screenshot_delay_ms`) to return the screen after the action in the same
call. `rollback` and `undo` return a new `Capsule` (a new id): use it from there on.

```python
box = cap.capsules.launch("ubuntu-22.04-desktop", size="2c4g", screen="1920x1080")
box.open("https://staging.example.com", wait_ms=5000)          # your app
box.fill_by_name("Email", "qa@example.com", wait_ms=5000)
box.click_text("Sign in")
if not box.verify({"role": "heading", "name": "Dashboard"}):
    box.handoff("Please finish the sign-in, then hand the screen back")
before = box.checkpoint("signed-in")
# ... something risky ...
box = box.rollback(before["id"])                                 # a fresh capsule from the checkpoint
box.destroy()
cap.templates.delete(before)                                     # checkpoints are billed by size until deleted
```

A checkpoint is a saved template, billed by its stored bytes until it is deleted. Delete it with
`cap.templates.delete(checkpoint)` (the dict, or its id) once no capsule restored from it runs; it does not need the
capsule it was saved from, which `rollback` has already destroyed.

## Launch options

`template` (positional), `size`, `region`, `bundle`, `snapshot`, `skill` and `skill_version`, `volumes`, `env`,
`on_start`, `on_destroy`, `record` and `record_fps`, `receipt`, `timezone`, `locale`, `keyboard`, `screen` (`"1920x1080"`
or `(1920, 1080)`, Linux desktop), `egress` (a network allowlist of addresses, ranges and domain names; `[]` takes the
capsule off the internet), `persistent` with `idle_minutes`, `ephemeral_public_key`, `wait_for` (`"exec"` or `"ssh"`),
`team_id`, `idempotency_key`, `create_timeout`.

A launch carries an Idempotency-Key: while the API is still creating the capsule (202) or when a gateway drops the
request, it asks again with the same key, so one call always gets the one capsule it launched. A refusal (no capacity,
a policy, no credit) is never asked again. `rollback` and `undo` launch the same way.

## The team

`cap.teams`, `cap.billing` (`balance`, `pricing`, `availability`), `cap.api_keys`, `cap.templates`, `cap.bundles`,
`cap.catalog`, `cap.volumes`, `cap.sharing`, `cap.recordings` (team-wide: `list`, `delete`, `policy`), `cap.demos`
(shareable live demo links), `cap.webhooks` (`create`, `list`, `delete`, `rotate_secret`, `test`, `deliveries`),
`cap.limits()`.

## Skills and runs

Learn a job once, then repeat it in minutes. A skill is an Agent Skills folder (`SKILL.md`) plus
`capsulate/skill.json`: the environment it was learned on, procedures, checks and traps.

```python
run = cap.runs.start(skill="invoice", inputs={"customer": "Acme"}, launch=True)
run = cap.runs.wait(run["runId"])                 # until it finishes or needs you
if run["status"] == "needs_input":
    cap.runs.answer(run["runId"], {"total": "1200"})
```

A task is a job in plain words that a model does on a desktop capsule's screen, with its variables and files (0.1.2):

```python
import os

box = cap.capsules.launch("ubuntu-22.04-desktop", size="2c4g")
t = cap.runs.task(
    "Total the invoices in the sheet and write the sum in cell D1",
    session_id=box.id,
    model={"provider": "capsulate"},  # or {"provider": "anthropic", "key": "ANTHROPIC_KEY"}
    env={"SHEET_PASSWORD": os.environ["SHEET_PASSWORD"]},  # secret variables, set before the model starts
    files=[{"name": "invoices.xlsx", "content": open("invoices.xlsx", "rb").read()}],  # copied to ~/Desktop
)
r = cap.runs.wait(t["runId"])
if r["status"] == "needs_input":
    cap.runs.reply(r["runId"], "Only December's")
```

`cap.runs.models()` says which models your team may use now; `capsule={"templateId": ..., "env": ...}` instead of
`session_id` launches a fresh desktop for the task (destroyed after unless `keep`).

`cap.skills`: `list`, `get`, `save` (creates the skill, or adds a version when the name is taken), `create`,
`add_version`, `versions`, `approve`, `reject`, `rollback`, `environment`, `rehearse`, `set_weekly`, `export`, `import_`.
`cap.runs`: `start`, `task`, `reply`, `models`, `get`, `wait`, `answer`, `retry`, `skip`, `fix`, `cancel`, `list`. `cap.inbox.list()`.
`cap.lessons`: a person teaches on the shared screen, or the AI teaches itself (`start`, `note`, `finish`, `digest`,
`draft`, ...); the digest is what your AI reads to write the skill.

## Typed answers

Answers are plain dicts; `capsulate.models` types them as `TypedDict`s written from `docs/api/openapi.yaml`, so an
editor and a type checker know their keys (`ExecResult`, `CapsuleData`, `Run`, `SkillDetail`, ...). A key the API
always sends is required in the type; read any other with `.get()`.

## Errors

Every failed call raises `CapsulateError` with `status` (0 for a network failure), `code` (the API's machine code,
like `no_capacity` or `human_in_control`), `suggestion` (what to do instead, also in the message), `retry_after_sec`
and `body`, plus `is_auth_error`, `is_not_found`, `is_payment_required` and `is_human_in_control`.

## Webhooks

```python
from capsulate import verify_webhook, WebhookVerificationError

event = verify_webhook(secret, request.headers, raw_body)   # whsec_... from cap.webhooks.create
```

Deliveries are signed the Standard Webhooks way. Pass the raw body as received; a delivery stamped more than five
minutes from now is refused, so a captured one cannot be replayed.

## Configuration

`Capsulate(api_key=None, *, token=None, base_url=None, team_id=None, timeout=None, headers=None, user_agent=None,
allow_insecure_base_url=None, http_client=None)`; `timeout` is 120 s unless set. Environment: `CAPSULATE_API_KEY`, `CAPSULATE_TOKEN`,
`CAPSULATE_BASE_URL`, `CAPSULATE_TEAM_ID`. Credentials go only to an `https://` origin (plain `http://` only to
localhost, or with `CAPSULATE_ALLOW_INSECURE_BASE_URL=1`).

## With agent frameworks

`examples/openai_agents.py` (OpenAI Agents SDK), `examples/langchain_agent.py` (LangChain 1.x),
`examples/async_many.py` (ten capsules in parallel).

## Develop

```bash
pip install -e '.[test]' && pytest
```

The asyncio client in `src/capsulate/_async` is the source; `python tools/unasync.py` writes the blocking client in
`src/capsulate/_sync` from it. `python tools/gen_models.py` writes `src/capsulate/models.py` from
`docs/api/openapi.yaml`. The tests fail when either is stale, type-check the package strictly, check every call against
the OpenAPI document, run the long command scripts on a real shell, and compare the calls with the TypeScript SDK.
