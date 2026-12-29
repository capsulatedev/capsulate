# @capsulate/sdk

The official [Capsulate](https://capsulate.dev) SDK: launch and drive isolated cloud
sandboxes ("capsules") from JavaScript / TypeScript. This one client powers the `cap`
CLI, the Capsulate MCP server, and your own agents. Everything you can do in the
Capsulate dashboard, you can do here (API/UI parity is a platform law).

## Install

```bash
npm install @capsulate/sdk
```

## Quickstart

```ts
import { Capsulate } from "@capsulate/sdk";

const cap = new Capsulate({ apiKey: process.env.CAPSULATE_API_KEY });

// Launch a capsule and wait until it is ready.
const c = await cap.capsules.launch({
  template: "ubuntu-22.04-headless",
  size: "1c2g",
});

// Run code inside it.
const out = await c.exec(["python3", "-c", "print(40 + 2)"]);
console.log(out.stdout); // "42\n"

// A longer command: timeoutSec up to 600 (default 30). The call waits for it (past 90 s it runs as a background job in
// the capsule, so no single request outlasts the API's 2-minute limit); past timeoutSec, out.timedOut is true.
await c.exec(["python3", "train.py"], { timeoutSec: 300 });

// Read & write files.
await c.writeFile("/workspace/app.py", "print('hi from the capsule')");
console.log(await c.readFileText("/workspace/app.py"));

// Clean up.
await c.destroy();
```

A headless capsule comes from a warm pool: on production it answers its first command 0.46 s after the
launch call at the median (December 2026, measured from Türkiye), a Linux desktop 1.1 s.

## Tasks: a model does the job (0.9.2)

Give a desktop capsule a job in plain words, with its variables and files, and a model does it on the screen. Each
action is a step of the run; a question from the model waits for your answer.

```ts
import { readFile } from "node:fs/promises";

const box = await cap.capsules.launch({ template: "ubuntu-22.04-desktop", size: "2c4g" });
const t = await cap.runs.task("Total the invoices in the sheet and write the sum in cell D1", {
  sessionId: box.id,
  model: { provider: "capsulate" },               // or your own key by its saved name:
  // model: { provider: "anthropic", key: "ANTHROPIC_KEY" }, with agent: "claude-code" for Claude Code in the desktop
  env: { SHEET_PASSWORD: process.env.SHEET_PASSWORD! },   // set as secret variables before the model starts
  files: [{ name: "invoices.xlsx", content: await readFile("invoices.xlsx") }],   // copied to ~/Desktop
  limits: { maxMinutes: 10, maxCredits: 50 },
});
let r = await cap.runs.wait(t.runId);
if (r.status === "needs_input") {               // r.waiting.question
  await cap.runs.reply(r.runId, "Only December's");
  r = await cap.runs.wait(r.runId);
}
console.log(r.report, r.usage);
```

`capsule: { templateId, size, env }` instead of `sessionId` launches a fresh desktop for the task and destroys it
afterwards unless `keep`. Files need a running capsule. `runs.models()` says which models your team may use now:
tasks run where the server has them switched on, and the Capsulate model, paid in credits, opens after a first
purchase (`runs.models()` also says when a new account's free run is open).

## Launch options (0.8.0)

```ts
// Network allowlist: the capsule opens connections only to these IPv4 addresses, CIDR ranges and domain
// names, and resolves only the listed names. `{ allow: [] }` takes it off the internet.
const sandbox = await cap.capsules.launch({
  template: "ubuntu-22.04-headless",
  size: "1c2g",
  egress: { allow: ["pypi.org", "*.pythonhosted.org", "203.0.113.0/24"] },
});
console.log(sandbox.data.egress); // { allow: [...] }

// A persistent computer: no time limit; it sleeps after `idleMinutes` without use (5 to 1440, default 15)
// and the next call wakes it with its files, apps and sign-ins. Linux only, for teams with persistent
// computers switched on (otherwise 403).
const box = await cap.capsules.launch({ template: "ubuntu-22.04-headless", size: "1c2g", persistent: true, idleMinutes: 30 });
```

`waitFor` (`"exec"` or `"ssh"`) and `Capsule.ready` are for exec-ready launches (decision 68): a plain
headless launch may answer as soon as commands and files work while its SSH login finishes in the
background, and `ready` says what is still finishing. `waitFor: "ssh"` waits for SSH. Until the API runs
exec-ready launches it ignores `waitFor` and `ready` is absent. See `CHANGELOG.md`.

## Authentication

| Credential | How to get it | Good for |
| --- | --- | --- |
| **API key** (`cap_live_…`) | Dashboard → **Settings → API & Keys**, or `cap apikey create` | Agents, CI, the MCP server |
| **Access token** (JWT) | An interactive login (`cap login`) | Team / billing administration |

```ts
new Capsulate({ apiKey: "cap_live_…" });            // recommended
new Capsulate({ token: "<jwt>", baseUrl: "…" });    // interactive
```

Environment fallbacks: `CAPSULATE_API_KEY`, `CAPSULATE_TOKEN`, `CAPSULATE_BASE_URL`,
`CAPSULATE_TEAM_ID`.

The base URL must be `https://`, or `http://` on `localhost`, `127.0.0.0/8` or `::1`, so your key
never crosses the network unencrypted. To allow plain `http://` elsewhere, pass
`allowInsecureBaseUrl: true` or set `CAPSULATE_ALLOW_INSECURE_BASE_URL=1`.

## What's available

- **Capsules**: `create` / `launch` / `list` / `history` / `get` / `destroy` / `suspend` / `resume`
- **Interaction**: `exec`, `run`, `readFile`, `writeFile`, `setEnv`
- **Computer-use**: `screenshot`, `click`, `move`, `scroll`, `drag`, `type`, `key`
  - Each input verb takes optional `{ screenshot: true, screenshotDelayMs }` to capture the
    resulting frame in the same call (act→observe): `await c.click(x, y, { screenshot: true, screenshotDelayMs: 300 })`
    returns the post-action screenshot on `result.screenshot`. The delay lets the UI settle first.
- **Recordings**: `recordings.{list,start,stop,status,download}`; team-wide `cap.recordings.{list,delete,policy}`
- **Results**: `capsule.result()` / `capsules.result(id)`: each step with its check, the verdict, the recording
  and the skill runs of a run; `Capsule.resultUrl` is the page a person opens
- **Snapshots**: `snapshots.{list,create,delete}` (+ restore via `capsules.create({ snapshot })`)
- **Volumes**: `volumes.{create,list,get,delete,attach,detach}`
- **Templates / Bundles / Catalog**: `templates.list`, `bundles.list`, `catalog.list`
- **Sharing & Ports**: `sharing.{share,guests,setGuestPermission,removeGuest}`, `ports.{forward,remove}`
- **Account**: `teams.list`, `billing.balance`, `apiKeys.{list,create,revoke}`
- **Skills** (0.7.0), to learn a job once and replay it in minutes:
  - `skills.{list,get,save,versions,approve,reject,rollback,import,export,environment,rehearse,setWeekly}`: a skill is an
    Agent Skills folder (`SKILL.md`) plus `capsulate/skill.json` (environment, inputs, procedures, checks, traps).
  - `capsules.launch({ skill })` starts its environment; `runActions` takes `{ do: "use", procedure, args }`.
  - `runs.{start,get,list,continue,cancel}` run a procedure in the background and wait for your answers; `inbox.list()`.
  - `runs.{task,reply,models}` (0.9.2): a model does a job in plain words on a capsule, with its variables and files.
  - `lessons.{start,note,pause,resume,finish,discard,digest,draft,onCapsule,addAudio}`: a person teaches on the shared
    screen (each click joined to the element it hit, passwords masked, optionally video and voice), or the AI teaches
    itself toward a goal; the digest is what your AI reads to write the skill.

```ts
const lesson = await cap.lessons.start({ sessionId: c.id, title: "Export a PDF", goal: "Export the report with its charts", mode: "ai" });
// ... the AI works on the capsule; every step is logged ...
await cap.lessons.finish(lesson.lessonId);
const digest = await cap.lessons.digest(lesson.lessonId); // then cap.skills.save(...)
```

Errors are thrown as `CapsulateError` (`.status`, `.body`, `.isAuthError`, …).

> Types mirror the platform's authoritative Go contracts; see the in-dashboard
> **Docs** section or the OpenAPI spec at `docs/api/openapi.yaml`.
