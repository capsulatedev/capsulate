# Capsulate GitHub Action

Run any command inside a fresh, **isolated Capsulate capsule** straight from your CI, and
(optionally) post the result back to the pull request. Use it to run untrusted pull requests,
get a reproducible test machine, or check that a repository actually builds, in a throwaway
sandbox that is destroyed when the run finishes.

## Setup

1. Create a Capsulate API key (dashboard, **Settings, API & Keys**, scopes
   `capsule:create`, `capsule:read`, `capsule:exec`, `capsule:destroy`).
2. Add it as a repo secret named `CAPSULATE_API_KEY`.

## Usage

```yaml
# .github/workflows/capsulate.yml
name: Run in Capsulate
on: [pull_request]

jobs:
  sandbox:
    runs-on: ubuntu-latest
    permissions:
      pull-requests: write   # to post the result comment
    steps:
      - uses: capsulatedev/run-action@v1
        with:
          api-key: ${{ secrets.CAPSULATE_API_KEY }}
          template: ubuntu-22.04-headless
          run: |
            git clone "$REPO_URL" repo && cd repo && git checkout "$REPO_SHA"
            # ...build / test / lint inside the isolated capsule:
            if [ -f package.json ]; then npm ci && npm test; fi
```

The action launches a capsule, starts your `run` script inside it (with `$REPO_URL` and
`$REPO_SHA` set), prints its output (stdout and stderr together, in order) into the job log while
it runs, posts a ✅/❌ summary comment to the PR, and destroys the capsule. The step fails if the
command's exit code is not zero.

### Inputs
| Input | Default | Notes |
| --- | --- | --- |
| `api-key` | required | `cap_live_...` |
| `run` | required | Shell command(s) to run in the capsule |
| `template` | `ubuntu-22.04-headless` | A Linux template to launch |
| `size` | `1c2g` | Resource size. `1c2g` runs on every plan; larger sizes need a paid plan |
| `timeout-minutes` | `30` | How long the command may run (1 to 1440). The capsule's own time limit still applies (60 minutes on Free) |
| `base-url` | `https://api.capsulate.dev` | API base (self-hosted: your gateway) |
| `team-id` | resolved from key | Team to bill |
| `record` | `auto` | Record the screen and save the MP4 on the runner: `auto` records a desktop template, `true` or `false` |
| `comment` | `true` | Post the result as a PR comment |
| `github-token` | `github.token` | Token used for that comment |

### Outputs
`exit-code` (124 when the command ran past `timeout-minutes`), `session-id`, `video` (the path of
the screen recording on the runner, empty when none was made).

### Desktop mode: a UI test on a real screen, with a video

With a Linux desktop template the command runs at the desktop, as its user and with `DISPLAY=:1`,
so your UI test (Playwright, an Electron or GTK app, xdotool) drives a real screen. The screen is
recorded from launch to the end of the command, the MP4 is saved on the runner before the capsule
is destroyed, and the job summary and the PR comment point to it. Upload it as an artifact:

```yaml
    steps:
      - id: cap
        uses: capsulatedev/run-action@v1
        with:
          api-key: ${{ secrets.CAPSULATE_API_KEY }}
          template: ubuntu-22.04-desktop
          run: |
            git clone "$REPO_URL" app && cd app && git checkout "$REPO_SHA"
            ./scripts/ui-test.sh      # starts your app and drives it on the desktop
      - if: always() && steps.cap.outputs.video != ''
        uses: actions/upload-artifact@v4
        with:
          name: capsulate-video
          path: ${{ steps.cap.outputs.video }}
```

`if: always()` keeps the video of a failing test, which is when you want it most. A missing
recording (no frames, a failed download) is a warning in the log, never a failed step. Commands
run as the desktop user: use `sudo` (no password) to install packages. A headless template never
records, and `record: true` with one is an error.

### Long commands

One API call can wait at most 600 seconds for a command, and `api.capsulate.dev` sits behind
Cloudflare, which drops a request that has no answer after 100 seconds. So the action does not
wait for your command in one call: it starts the command in the background inside the capsule,
then asks for its progress every 20 seconds or so with short calls, printing the new output each
time, until the command ends or `timeout-minutes` pass. A call that fails at the network or a
gateway is asked again. Output past 16 MiB is not printed into the job log; the command keeps
running.

### What the capsule's output can and cannot do

The command's output usually comes from the code under test, so the action treats it as untrusted:

- It is printed into the job log with workflow commands switched off (`::stop-commands::` with a random token that never leaves the runner), so a line such as `::error::`, `::add-mask::` or `::set-output::` in the output is plain text and cannot change the job.
- In the PR comment it sits inside a code fence longer than any run of backticks in it, so it cannot close the block and add its own links, images or mentions.
- Inputs and event fields reach the script only through environment variables, never as expressions inside the script.

Tests: `node --test integrations/github-action/test/action.test.mjs` (offline; needs bash, sh, curl,
jq, base64 and setsid). The fake API runs each command on the test machine as a capsule would, and
refuses an exec over the API's 600-second limit or one that could wait past the edge's 100 seconds.

> **Publishing:** this composite action lives in the monorepo at
> `integrations/github-action/`. It is published by copying this folder to
> `capsulatedev/run-action`, tagging the release (`v1.0.2`) and moving `v1` to it.
