# cap — the Capsulate CLI

Launch and drive isolated cloud sandboxes ("capsules") from your terminal. Full
parity with the Capsulate dashboard and API.

## Start in one command

```bash
npx @capsulate/cli@latest init
```

`cap init` signs you in through the browser (or keeps the credential you already have),
offers to install the Capsulate skill for Claude Code and other agents that read
`~/.agents/skills`, launches a Linux desktop and opens a view-only link so you can
watch it. Run it again at any time: it skips what is already done.

```bash
cap init --yes                 # install the skill without asking
cap init --no-skill            # skip the skill
cap init --no-launch           # sign in and install the skill only
cap init -s 1c2g --ttl 30      # choose the size and how long the watch link lasts
cap init --no-open             # print the watch link instead of opening it
cap init --invite <link>       # open your invite link first, then sign in
```

## Install

```bash
npm install -g @capsulate/cli
```

## Authenticate

```bash
# Recommended for agents / CI — paste an API key from the dashboard (Settings → API & Keys):
cap login --api-key cap_live_xxx

# Or log in interactively (for team / billing administration):
cap login --email you@example.com
```

Credentials live in `~/.capsulate/config.json`. You can also use env vars
(`CAPSULATE_API_KEY`, `CAPSULATE_BASE_URL`, `CAPSULATE_TEAM_ID`) or global flags
(`--api-key`, `--base-url`, `--team`, `--json`).

## Common commands

```bash
cap launch -t ubuntu-22.04-headless -s 1c2g --wait   # launch + wait for ACTIVE
cap launch -t ubuntu --allow pypi.org "*.pythonhosted.org"   # only these destinations (0.8.0)
cap launch -t ubuntu --no-network                     # no internet at all (0.8.0)
cap launch -t ubuntu --persistent --idle-minutes 30   # a computer that sleeps when idle (0.8.0)
cap ls                                                # list active capsules
cap exec <id> python3 -c "print(42)"               # run a command
cap exec --timeout 300 <id> python3 train.py          # give it up to 600 s (default 30)
cap run <id> "print(40+2)" --lang python              # run a snippet
cap cp ./app.py <id>:/workspace/app.py                # upload a file
cap cp <id>:/workspace/out.txt ./out.txt              # download a file
cap env set <id> NODE_ENV=production                   # set env vars
cap shot <id> -o frame.png                            # desktop screenshot
cap shot <id> --format jpeg --scale 0.5 -o small.jpg  # a smaller one
cap click <id> 100 200                                # computer-use
cap element <id> set_value --role text --value hello  # act on an element, no coordinates
cap open <id> notepad --wait-ms 8000                  # open an app and wait for its window
cap wait-for <id> absent --role dialog                # wait instead of sleeping
cap actions <id> @steps.json --observe screenshot     # several steps in one call
cap snapshot create <id> -n before-upgrade            # snapshot
cap volume create data 10                             # 10 GB persistent volume
cap share create <id> teammate@x.com -p interactive   # share a capsule
cap capsule destroy <id>                              # tear down
cap task "Total the sheet" --capsule <id> --file ./invoices.xlsx -e SHEET_PASSWORD=... -w   # a model does it (0.9.2)
cap task "Export the report as PDF" --template ubuntu-22.04-desktop --key ANTHROPIC_KEY -w   # on your own key
cap runs reply <runId> "Only December's"              # answer the model's question
cap runs models                                       # which models your team may use now
```

Add `--json` to any command for machine-readable output. A capsule's SSH key and desktop password are hidden in it; `--show-secrets` prints them. Run `cap <command> --help`
for the full option list, or `cap docs` to open the documentation.

## Full command map

| Area | Commands |
| --- | --- |
| Auth | `login`, `configure`, `whoami`, `logout` |
| Capsules | `launch`, `ls`, `capsule create/list/history/get/destroy/suspend/resume` |
| Interaction | `exec`, `run`, `cp`, `env set` |
| Computer-use | `shot`, `screen`, `click`, `move`, `scroll`, `drag`, `type`, `key`, `ui-tree`, `find`, `wait`, `wait-for`, `element`, `window`, `windows`, `focus`, `open`, `clipboard`, `ocr`, `trace`, `actions` |
| Browser | `browser <id> <verb>` (open, navigate, tabs, snapshot, click, fill, select, press, scroll, wait, text, eval, screenshot) |
| Live | `live`, `control` (take, release, pace), `handoff`, `say` |
| Snapshots | `snapshot create/list/delete/restore` |
| Recordings | `record start/stop/status/list/download/all/rm/policy` |
| Results | `result <id>`: a run's verdict, each step with its check, the recordings and the result page link |
| Volumes | `volume create/list/get/delete/attach/detach` |
| Sharing | `share create/list/revoke`, `port forward/rm` |
| Catalog | `catalog`, `bundles`, `templates`, `pricing`, `availability` |
| Account | `team list/members`, `billing balance`, `apikey list/create/revoke` |
