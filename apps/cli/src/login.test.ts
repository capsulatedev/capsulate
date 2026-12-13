// BUG-167 and BUG-170 item 6 (third fresh user walk, 2026-12-13): the browser sign-in ends with a next command, and
// a run that cannot wait (a coding agent's shell shows output only when the command ends) prints the link and code,
// keeps them, and the next run waits for the same code. Every network call, file write and clock is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CliConfig } from "./config.js";
import type { DevicePoll } from "./auth.js";
import { webLogin, freshPendingLogin, pendingMessage, NEXT_AFTER_LOGIN, type WebLoginIO } from "./commands/auth.js";

const API = "https://api.capsulate.dev";
const DASH = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`);

function fakeIO(polls: DevicePoll[], start = 1_000_000) {
  let t = start;
  const io = {
    starts: 0,
    pollsSeen: [] as string[],
    saved: [] as CliConfig[],
    finished: [] as Array<{ apiKey: string; next: boolean; cfg: CliConfig }>,
    text: "",
    opened: [] as string[],
  };
  const impl: WebLoginIO = {
    start: async () => {
      io.starts++;
      return { deviceCode: `dev-${io.starts}`, userCode: "ABCD-EFGH", verificationUrl: "https://app.capsulate.dev/cli-auth?code=ABCD-EFGH", expiresIn: 600, interval: 3 };
    },
    poll: async (_b, code) => {
      io.pollsSeen.push(code);
      return polls.shift() ?? { status: "pending" };
    },
    finish: async (_b, cfg, a, next) => {
      io.finished.push({ apiKey: a.apiKey, next, cfg });
    },
    save: (c) => {
      io.saved.push(c);
    },
    write: (s) => {
      io.text += s;
    },
    open: (u) => {
      io.opened.push(u);
      return true;
    },
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  };
  return { io, impl };
}

test("after a sign-in, cap login names the next command, a size every plan may launch (BUG-167)", () => {
  const text = NEXT_AFTER_LOGIN.join("\n");
  assert.match(text, /cap init/);
  assert.match(text, /cap launch -t ubuntu-desktop -s 1c2g --wait/);
  assert.doesNotMatch(text, DASH);
});

test("waiting: approved on the second poll, the code is kept until then and dropped after", async () => {
  const { io, impl } = fakeIO([{ status: "pending" }, { status: "approved", apiKey: "k1", teamName: "Acme" }]);
  assert.equal(await webLogin(API, {}, {}, impl), "done");
  assert.equal(io.starts, 1);
  assert.deepEqual(io.pollsSeen, ["dev-1", "dev-1"]);
  assert.equal(io.saved[0].pendingLogin?.deviceCode, "dev-1");
  assert.equal(io.saved.at(-1)!.pendingLogin, undefined);
  assert.deepEqual(io.finished.map((f) => [f.apiKey, f.next]), [["k1", true]]);
  assert.equal(io.finished[0].cfg.pendingLogin, undefined);
  assert.match(io.text, /sign in or create a free account/);
  assert.match(io.text, /Your code: ABCD-EFGH/);
  assert.deepEqual(io.opened, ["https://app.capsulate.dev/cli-auth?code=ABCD-EFGH"]);
});

test("not waiting: one poll, the link and code are printed and kept, and the caller is told it is pending", async () => {
  const { io, impl } = fakeIO([{ status: "pending" }]);
  assert.equal(await webLogin(API, {}, { wait: false }, impl), "pending");
  assert.deepEqual(io.pollsSeen, ["dev-1"]);
  assert.equal(io.saved.at(-1)!.pendingLogin?.deviceCode, "dev-1");
  assert.equal(io.finished.length, 0);
  assert.match(io.text, /cli-auth\?code=ABCD-EFGH/);
  assert.doesNotMatch(io.text, /Waiting for approval/);
  assert.match(pendingMessage("cap init"), /then run `cap init` again/);
});

test("the next run picks up the same code, finishes on approval, and init gets no Next lines", async () => {
  const kept = { baseUrl: API, deviceCode: "dev-earlier", userCode: "WXYZ-2346", verificationUrl: "https://app.capsulate.dev/cli-auth?code=WXYZ-2346", expiresAt: 1_000_000 + 300_000, interval: 3 };
  const { io, impl } = fakeIO([{ status: "approved", apiKey: "k2" }]);
  assert.equal(await webLogin(API, { pendingLogin: kept }, { wait: false, next: false }, impl), "done");
  assert.equal(io.starts, 0);
  assert.deepEqual(io.pollsSeen, ["dev-earlier"]);
  assert.match(io.text, /Still waiting for this sign-in from an earlier run/);
  assert.deepEqual(io.opened, [], "a resumed code does not open the browser again");
  assert.deepEqual(io.finished.map((f) => [f.apiKey, f.next]), [["k2", false]]);
});

test("a kept code for another API, or about to expire, is not used", () => {
  const p = { baseUrl: API, deviceCode: "d", userCode: "u", verificationUrl: "v", expiresAt: 100_000, interval: 3 };
  assert.equal(freshPendingLogin({ pendingLogin: p }, API, 50_000)?.deviceCode, "d");
  assert.equal(freshPendingLogin({ pendingLogin: p }, "https://api.example.com", 50_000), undefined);
  assert.equal(freshPendingLogin({ pendingLogin: p }, API, 90_000), undefined);
  assert.equal(freshPendingLogin({}, API, 0), undefined);
});

test("an expired code is dropped and the person is told to start again", async () => {
  const { io, impl } = fakeIO([{ status: "expired" }]);
  await assert.rejects(webLogin(API, {}, { wait: false }, impl), /expired/);
  assert.equal(io.saved.at(-1)!.pendingLogin, undefined);
});
