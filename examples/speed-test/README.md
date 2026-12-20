# speed-test

## What it does

Times the three things people ask about first, from your own machine, with the published SDK:

| Step | Starts | Ends |
| --- | --- | --- |
| create | `capsules.launch(...)` is called | the API hands the capsule over, ready for commands |
| first command | `exec(["echo", "ok"])` on that new capsule | the answer `ok` is back |
| snapshot | `checkpoint(...)` is called | the API says the snapshot is captured |

Then it deletes the snapshot, destroys the capsule, waits until the capsule is gone and starts the next round.
At the end it prints the median, p95, minimum and maximum of each step.

Rounds run one after the other, so it works on a fresh Free account (one capsule at a time, at most three
snapshots). Every time is wall clock on your machine, so it includes your network to the API. Nothing is hidden:
there is no warm-up round, and a step that fails is counted and printed (`3/4` means three of four tries worked).
The clean-up is not timed.

## Run it

```bash
npm install
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
npm start
```

Options (after `--`):

```bash
npm start -- --rounds 20                 # default 10, at most 100
npm start -- --size 1c512m               # default 1c2g
npm start -- --template ubuntu-22.04-desktop
npm start -- --region hel1               # default: the API picks
npm start -- --json result.json          # also write every round as JSON
npm start -- --gap-sec 5                 # default 12, see "Expected time"
```

The output looks like this (the numbers here are made up; yours are the point):

```
Capsulate speed test, 2026-12-20T09:00:00.000Z
@capsulate/sdk 0.9.1, Node v22.12.0, https://api.capsulate.dev
ubuntu-22.04-headless, size 1c2g, region any (the API picks), 10 rounds one after the other

round  create      first command  snapshot    region / node
    1  812 ms      164 ms         640 ms      fsn1 / worker-fsn-01
    2  790 ms      158 ms         602 ms      fsn1 / worker-fsn-01
  ...

               ok      median   p95      min      max
create         10/10   ...
first command  10/10   ...
snapshot       10/10   ...

10 of 10 rounds completed, 0 failed.
```

It exits with code 1 if any round failed. It stops early on `401` (bad key) or `402` (no credits), and after three
failed rounds in a row, so a broken setup does not keep spending.

## Reading the numbers

- **create** on a headless template is usually a capsule taken from the warm pool. When the pool for your size and
  region is empty, the capsule boots cold and that round is slower: it is counted like every other round.
- **first command** is one API round trip into the capsule and back. Most of it is your network distance to the API.
- **snapshot** is a copy-on-write capture of the disk. The first call on a brand new capsule also waits for its
  login to finish setting up, which usually takes a fraction of a second.
- `region / node` shows where each capsule ran, as the API reports it.

## Expected time

About 2 minutes for 10 rounds. A round itself takes a few seconds; the rest is the pacing: a round makes about eight
API requests, and starting one every 12 seconds keeps a Free key under its 60 requests a minute. On a paid plan you
can lower it with `--gap-sec`.

## Expected cost

One `1c2g` (Micro) capsule per round, alive for a few seconds. Budget 10 seconds each:

```
8 credits/hour x 10 rounds x 10 seconds = 8 x 100 / 3600 = about 0.22 credits = about 0.002 USD
```

The snapshot is storage, held for about a second and then deleted, so it rounds to nothing. A new account's 100 free
credits cover this test hundreds of times.

## What to change first

- `--size 2c4g` or `--template ubuntu-22.04-desktop` to time the machine you will really use.
- Add your own step to `runRound` (a package install, a file upload) and time it the same way.
