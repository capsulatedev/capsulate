# github-action-pr-test

## What it does

Runs a pull request's test suite inside a fresh, isolated capsule instead of on the CI runner,
and posts the result back as a PR comment. The capsule is a real VM with its own kernel, so a
test suite that needs Docker, privileged mounts, KVM, or simply a machine that nothing else has
touched behaves the way it does on a laptop.

`pr-test.yml` is the whole workflow. It detects the project type (npm, pip, go) and runs the
obvious command.

## Install it

1. Copy `pr-test.yml` into `.github/workflows/` in your repository.
2. Add a repository secret `CAPSULATE_API_KEY` with a `cap_live_...` key from the dashboard
   (Settings, API and Keys).
3. Open a pull request.

The action is `capsulatedev/run-action@v1`. Its inputs:

| Input | Default | What it is |
| --- | --- | --- |
| `api-key` | required | The key, from a repository secret |
| `run` | required | Shell commands to run inside the capsule. `REPO_URL` and `REPO_SHA` are set for you |
| `template` | `ubuntu-22.04-headless` | Template or OS to launch |
| `size` | `1c2g` | Resource size. `1c2g` runs on every plan; larger sizes need a paid plan |
| `timeout-minutes` | `30` | How long the command may run, 1 to 1440 (the capsule's own limit still applies: 60 minutes on Free) |
| `base-url` | `https://api.capsulate.dev` | API origin |
| `team-id` | resolved from the key | Team id |
| `comment` | `true` | Post the result as a PR comment |
| `github-token` | `github.token` | Token used for that comment |

It sets two outputs, `exit-code` (124 when the command ran past `timeout-minutes`) and `session-id`, so
later steps can branch on the result. The command's output streams into the job log while it runs.

## Expected time

About 30 seconds of overhead on top of your test suite: a warm launch is roughly 2 seconds, the
clone and the install are whatever they normally are, and the capsule is destroyed at the end of
the step even when the tests fail.

## Expected cost

The workflow's size is `1c2g`, 8 credits an hour. A 3-minute test run:

```
8 credits/hour x 3 minutes alive = 0.4 credits = 0.004 USD per pull request run
```

At 50 runs a month that is 20 credits, or 0.20 USD. A paid plan can raise it to `size: 2c4g`
(16 credits an hour) if the suite needs more than 2 GB of RAM.

Remember the free tier allows one capsule at a time, so two pull requests building at once will
have the second one answer `403` with code `policy_denied`. Ask for a higher concurrency limit
before pointing a busy repository at it.

## What to change first

- Replace the manifest detection with your actual command. The `run` input is plain shell.
- `template: ubuntu-22.04-desktop` if the suite needs a display (browser tests, screenshots).
- `comment: false` if you would rather read the job log than get a PR comment on every push.
