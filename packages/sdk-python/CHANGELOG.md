# Changelog

`capsulate` on PyPI, the Python SDK. Its version is its own; the calls follow the TypeScript SDK (`@capsulate/sdk`).

## 0.1.2 (2026-12-29)

- `runs.task(words, model=..., session_id=... | capsule=..., limits=...)` (FEAT-140, decision 95): a model does a job in plain words on a capsule's screen, on the Capsulate model (`{"provider": "capsulate"}`) or the team's own Anthropic key by name (`{"provider": "anthropic", "key": "ANTHROPIC_KEY"}`, with `"agent": "claude-code"` for Claude Code inside a Linux desktop). `runs.reply(run_id, answer)` answers its question, `runs.models()` says which models the team may use, and `runs.start()` takes `task`, `model`, `capsule` and `limits`. Types `RunModel`, `RunLimits`, `RunUsage`, `RunModelOptions`; `Run` has `task`, `model`, `usage`, `report`, `freeRun`.
- `runs.task()` takes the team's own OpenAI key too: `{"provider": "openai", "key": "OPENAI_KEY"}`.
- `set_env()` is typed as it answers: `EnvSetResult` has `applied` (how many variables the call set), not `count`, which the API does not send (BUG-222).
- `UndoResult` has `variablesLeftOut`: the names of the variables an undo's fresh copy did not get, since variable values are kept in memory only (SEC-213). Set them again on the copy.
- `runs.task(..., env=..., files=..., files_dir=...)`: the task's variables (in a new capsule's launch body, or as secret variables on a running one) and files (`TaskFile`: `{"name", "content"}`, at most 5 of 10 MiB, copied to a running capsule's desktop before the model starts and named in the task), as the TypeScript SDK (FEAT-140). Refused with `ValueError` before any call when files go with a capsule the run launches.
- The typed answers follow the API spec of 25 December: `DemoStartRun` and `DemoRunView` (demo links that start a skill run, FEAT-140), `TeamRunLimits` (a team's task limits), `TypeSecretRequest`, `TypeSecretResult` and `Secret` (team secrets typed by name, FEAT-30), and the persistent computer and restore fields of FEAT-107 and SEC-214.

## 0.1.1 (2026-12-20)

- `verify_webhook()` refuses an empty or missing secret (`""`, `"whsec_"`, `None`) with `WebhookVerificationError`. 0.1.0 decoded it to an empty HMAC key and accepted any delivery signed with that key, which anyone can make: a secret read as `os.environ.get("...", "")` while the variable was unset let forged deliveries through (SEC-202).
- `ui_tree(scope=...)` (FEAT-125): `"screen"`, the default for an interesting tree, lists only what is on the screen now; `"all"` every element. The answer has `scope` and `offscreen` (how many elements a screen tree left out).
- `set_screen_size()` and `screen=` on a Windows desktop: its seven sizes at 100% scale, `WINDOWS_DESKTOP_SCREEN_SIZES` (FEAT-111 round 2). Before, a Windows desktop answered 409 `screen_fixed`.
- The README (the PyPI page) names only the capsules every team can launch: headless Linux, a Linux desktop, and an Android phone in early access after a first purchase (BUG-202, BUG-206).

## 0.1.0 (2026-12-17)

The first release.

- One program, two clients: `Capsulate` blocks, `AsyncCapsulate` has the same methods for asyncio. The asyncio client
  is the source; `tools/unasync.py` writes the blocking one, and the tests fail when it is stale.
- Long commands (BUG-131): `exec(..., timeout_sec=91..600)` on Linux runs the command as a background job in the
  capsule and waits for it in calls of at most a minute, so no call outlasts the API's 2-minute edge limit. Waits
  interrupted by a network drop, a gateway (502, 503, 504, 520 to 524) or a deploy's plain-text 404 (BUG-135) are
  asked again. Past its timeout the answer has `timedOut`, the output so far and `outputDir`. A gateway's 524 on a
  single call says what it means. The job scripts are those of the TypeScript SDK, byte for byte (a test checks).
- The calls of the TypeScript SDK as of December 2026 (0.9.0 and its unreleased screen sizes): runs, skills, lessons and the inbox; checkpoints, `rollback` and `undo`;
  `trace`, `result`, `changes` and `report`; find, act, verify (`locate`, `find_and_click`, `click_text`,
  `fill_by_name`, `verify`, `run_actions`); element, window and menu actions, pixels, strokes, pen, touch, audio,
  screen size; handoff and ask with their waits, take and release control, pace, visibility, narration; the agent's
  browser (`box.browser`) and the phone of an Android capsule (`box.phone`, which waits while it boots); recordings,
  volumes, sharing, ports, demo links, webhooks, the catalog, bundles, templates, teams, billing and API keys.
- Typed answers: `capsulate.models` has a `TypedDict` for every schema of `docs/api/openapi.yaml` (written by
  `tools/gen_models.py`); the answers stay plain dicts.
- `verify_webhook(secret, headers, raw_body)`: Standard Webhooks signatures, five minute replay window.
- Launch options `bundle`, `skill_version`, `record_fps`, `receipt`, `timezone`, `locale`, `keyboard` and `screen`;
  `record=False` and `receipt=False` are sent, to switch off the server's default.
- `CapsulateError` has `retry_after_sec` (from `Retry-After`) and `suggestion`, which the message carries too
  (BUG-121). A client timeout says the client stopped waiting.
- An API key launch with no team set sends none and skips the team lookup (FEAT-34).
- `cap.templates.delete(template)` deletes a saved template or a checkpoint (the dict or its id), also after the
  capsule it was saved from is gone, so a checkpoint left by `rollback` stops being billed. The API's `Template` now
  documents `sessionId`, which the delete goes through.
