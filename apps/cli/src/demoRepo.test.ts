// FEAT-105 part 2: cap demo repo, over a fake client (no request leaves the process). The shell scripts are checked
// by running the quoting through a real shell where it matters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  checkRepoUrl,
  cloneScript,
  demoFromRepo,
  repoName,
  serviceScript,
  shq,
  type DemoRepoClient,
} from "./demoRepo.js";

type Call = { op: string; [k: string]: unknown };

function fakeClient(opts: { compose?: boolean; failAt?: RegExp; demoFails?: boolean } = {}) {
  const calls: Call[] = [];
  const client: DemoRepoClient = {
    capsules: {
      async launch(o) {
        calls.push({ op: "launch", ...o });
        return { id: "sess-build" };
      },
      async exec(id, cmd, o) {
        const script = cmd[cmd.length - 1] ?? "";
        calls.push({ op: "exec", id, sudo: cmd.slice(0, 4).join(" "), script, timeoutSec: o?.timeoutSec });
        if (opts.failAt?.test(script)) return { exitCode: 1, stdout: "", stderr: "boom\nthe last line" };
        if (script.includes("git clone")) {
          return { exitCode: 0, stdout: opts.compose ? "compose:compose.yaml\n" : "compose:none\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      async checkpoint(id, o) {
        calls.push({ op: "checkpoint", id, name: o?.name });
        return { id: "snap-1" };
      },
      async destroy(id) {
        calls.push({ op: "destroy", id });
      },
    },
    demos: {
      async create(o) {
        calls.push({ op: "demo", ...o });
        if (opts.demoFails) throw new Error("demo create refused");
        return { id: "demo-1" };
      },
      url: (id) => `https://app.capsulate.dev/demo/${id}`,
    },
  };
  return { client, calls };
}


test("a compose repository: clone, compose up, boot service, wait, save, destroy, then the link", async () => {
  const { client, calls } = fakeClient({ compose: true });
  const r = await demoFromRepo(client, { repo: "https://github.com/acme/shop", startUrl: "http://localhost:8080" });
  assert.deepEqual(r, {
    demoId: "demo-1",
    url: "https://app.capsulate.dev/demo/demo-1",
    snapshotId: "snap-1",
    buildCapsuleId: "sess-build",
    kept: false,
    mode: "compose",
  });
  assert.equal(calls[0]?.op, "launch");
  assert.equal(calls[0]?.template, "ubuntu-22.04-desktop");
  const execs = calls.filter((c) => c.op === "exec");
  assert.ok(execs.every((c) => c.sudo === "sudo -n bash -c"), "every step runs as root");
  assert.match(String(execs[0]?.script), /git clone --depth 1 -- 'https:\/\/github.com\/acme\/shop'/);
  assert.match(String(execs[1]?.script), /docker compose up -d --build/);
  assert.equal(execs[1]?.timeoutSec, 600);
  assert.match(String(execs[2]?.script), /systemctl enable capsulate-demo-app/);
  assert.match(String(execs[3]?.script), /http:\/\/localhost:8080/);
  const order = calls.map((c) => c.op);
  assert.ok(order.indexOf("checkpoint") < order.indexOf("demo"), "the link is made from the saved template");
  assert.ok(order.indexOf("checkpoint") > order.lastIndexOf("exec"), "saved only after the app answered");
  assert.ok(order.includes("destroy"));
  const demo = calls.find((c) => c.op === "demo");
  assert.deepEqual(
    { name: demo?.name, snapshotId: demo?.snapshotId, startUrl: demo?.startUrl, maxConcurrent: demo?.maxConcurrent, ttl: demo?.ttlMinutes },
    { name: "shop", snapshotId: "snap-1", startUrl: "http://localhost:8080/", maxConcurrent: 1, ttl: 30 },
  );
  assert.equal(calls.find((c) => c.op === "checkpoint")?.name, "demo: shop");
});

test("a repository without compose needs --setup or --run, and the build capsule is still destroyed", async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(demoFromRepo(client, { repo: "https://github.com/acme/tool" }), /--setup .*--run/);
  assert.deepEqual(calls.at(-1), { op: "destroy", id: "sess-build" });
  assert.ok(!calls.some((c) => c.op === "checkpoint" || c.op === "demo"));
});

test("--setup and --run: install once, then a service keeps the app running from boot", async () => {
  const { client, calls } = fakeClient({ compose: true });
  const r = await demoFromRepo(client, {
    repo: "https://gitlab.com/acme/notes.git",
    setup: "npm ci && npm run build",
    run: "npm start -- --port 3000",
    startUrl: "http://localhost:3000",
    name: "Notes",
  });
  assert.equal(r.mode, "custom", "the given commands win over the compose file");
  const scripts = calls.filter((c) => c.op === "exec").map((c) => String(c.script));
  assert.ok(scripts.some((s) => s.includes("npm ci && npm run build")));
  const svc = scripts.find((s) => s.includes("systemctl daemon-reload")) ?? "";
  assert.match(svc, /systemctl restart capsulate-demo-app/);
  assert.ok(!svc.includes("npm start"), "the run command goes in through base64, never as shell text");
  assert.equal(calls.find((c) => c.op === "demo")?.name, "Notes");
});

test("a failed step names the step and its last lines, and destroys the build capsule", async () => {
  const { client, calls } = fakeClient({ compose: true, failAt: /docker compose up -d --build/ });
  await assert.rejects(demoFromRepo(client, { repo: "https://github.com/acme/shop" }), /docker compose up failed \(exit code 1\):\nboom\nthe last line/);
  assert.equal(calls.at(-1)?.op, "destroy");
});

test("--keep keeps the build capsule", async () => {
  const { client, calls } = fakeClient({ compose: true });
  const lines: string[] = [];
  const r = await demoFromRepo(client, { repo: "https://github.com/acme/shop", keep: true }, (l) => lines.push(l));
  assert.equal(r.kept, true);
  assert.ok(!calls.some((c) => c.op === "destroy"));
  assert.ok(lines.some((l) => l.includes("Kept the build capsule sess-build")));
});

test("when the link cannot be made, the saved template is kept and the error says how to retry", async () => {
  const { client } = fakeClient({ compose: true, demoFails: true });
  await assert.rejects(
    demoFromRepo(client, { repo: "https://github.com/acme/shop", startUrl: "http://localhost:8080" }),
    /saved template snap-1 is kept: cap demo create 'shop' --snapshot snap-1 --start-url http:\/\/localhost:8080\//,
  );
});

test("only a public https repository: a sign-in in the address would reach every visitor", async () => {
  assert.throws(() => checkRepoUrl("https://user:ghp_secret@github.com/acme/private"), /public repository/);
  assert.throws(() => checkRepoUrl("https://ghp_secret@github.com/acme/private"), /public repository/);
  assert.throws(() => checkRepoUrl("git@github.com:acme/app.git"), /https address/);
  assert.throws(() => checkRepoUrl("http://github.com/acme/app"), /https/);
  const { client, calls } = fakeClient();
  await assert.rejects(demoFromRepo(client, { repo: "https://u:p@github.com/a/b" }));
  assert.equal(calls.length, 0, "nothing is launched");
});

test("a start url needs a desktop template, and --wait has bounds", async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(
    demoFromRepo(client, { repo: "https://github.com/a/b", template: "ubuntu-22.04-headless", startUrl: "http://localhost:1" }),
    /desktop/,
  );
  await assert.rejects(demoFromRepo(client, { repo: "https://github.com/a/b", waitSec: 900 }), /10 to 480/);
  assert.equal(calls.length, 0);
});

test("names come from the repository address", () => {
  assert.equal(repoName("https://github.com/acme/shop"), "shop");
  assert.equal(repoName("https://gitlab.com/acme/notes.git"), "notes");
  assert.equal(repoName("https://github.com/acme/shop/"), "shop");
});

test("quoting holds against a hostile value in a real shell", () => {
  const nasty = `x'; touch /tmp/pwned-demo-repo; echo '$(id)\`id\``;
  const out = execFileSync("bash", ["-c", `printf %s ${shq(nasty)}`]).toString();
  assert.equal(out, nasty);
  assert.match(cloneScript("https://github.com/a/b", nasty), /--branch 'x'\\''; touch/);
});

test("the run command is written to its script byte for byte", () => {
  const run = `PORT=3000 node server.js --name "it's \$HOME" 100%`;
  const script = serviceScript("custom", run);
  const b64 = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d > '\/opt\/capsulate-demo\/run.sh'/.exec(script)?.[1];
  assert.ok(b64);
  assert.ok(Buffer.from(b64, "base64").toString("utf8").includes(run));
});

