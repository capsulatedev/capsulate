# playwright-desktop

## What it does

Runs a Playwright test on a real Linux desktop that you can watch. The test (`test_todo.py`) runs
inside a Capsulate desktop capsule and drives the Chrome on its screen, so every step shows in the
live link and in the recording. The program launches the capsule, installs Playwright for Python,
runs the test, brings back a screenshot, and destroys the capsule.

Playwright's driver is a Node binary that needs `libatomic.so.1`. The Ubuntu desktop image does not
carry it yet, so the setup step installs `libatomic1` with `sudo apt-get` first (the desktop user has
passwordless sudo); when the library is already there, it skips that.

Playwright does not download a browser here. It attaches to the capsule's own Chrome over the
DevTools port the capsule opens on `127.0.0.1:9222`, which is reachable only from inside the
capsule.

```python
browser = p.chromium.connect_over_cdp("http://127.0.0.1:9222")
page = browser.contexts[0].new_page()
page.goto("https://demo.playwright.dev/todomvc/")
```

## Run it

```bash
npm install
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
npm start
```

Open the link it prints to watch the test type and tick the todos. Expected output, roughly:

```
launched sess-ubuntu-22.04-desktop-0a1b2c3d in 1840 ms
watch it live: https://app.capsulate.dev/live/sess-ubuntu-22.04-desktop-0a1b2c3d?t=...
playwright installed
PASS: 3 todos added, 1 completed, 2 left
saved todo.png, the page as the test left it
destroyed sess-ubuntu-22.04-desktop-0a1b2c3d after 75 s; the recording is on its run page in the dashboard
```

The exit code is the test's, so the program can sit in CI as it is.

## Your own tests

Replace `test_todo.py` with your test file, or copy a folder in with `box.writeFile` and run
`pytest`. The `page.wait_for_timeout(600)` lines slow the test to a pace a person can follow on the
live link; drop them for speed. For a test that should not touch the shared screen, launch a
headless Chromium with `p.chromium.launch()` instead (run `venv/bin/playwright install chromium`
first).

## Expected time

About 40 seconds, measured on a live run (2026-12-18): a few seconds to launch, then `libatomic1`
and `pip install playwright`, and seconds for the test.

## Expected cost

One Standard `2c4g` capsule at 16 credits an hour, metered per second; on the live run it was alive
34 seconds: about 0.151 credits, about 0.0015 USD. Commands, files and screenshots are free. The
recording is kept with the run.

## Files

- `src/index.ts`: launches, installs (`libatomic1` if missing, then Playwright), runs the test, saves `todo.png`, destroys.
- `test_todo.py`: the Playwright test that runs inside the capsule.
