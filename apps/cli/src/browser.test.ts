// openUrl hands a link from the API (the sign-in page of `cap login`, the console link of `cap live`)
// to the platform's opener. The link comes from whichever server --base-url, CAPSULATE_BASE_URL or the
// config names, so it is untrusted input on the user's own computer: only a plain http(s) link may be
// opened, and on Windows it must never pass through cmd.exe, which reads & | ^ ( ) < > and %NAME% in
// it as shell syntax. Every opener here is a fake: no test starts a real process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openUrl, type Spawner } from "./browser.js";

type Call = { cmd: string; args: string[]; detached?: boolean };

function fakeSpawn(): { calls: Call[]; spawn: Spawner } {
  const calls: Call[] = [];
  const spawn: Spawner = (cmd, args, options) => {
    calls.push({ cmd, args: [...args], detached: options.detached });
    return { on: () => undefined, unref: () => undefined };
  };
  return { calls, spawn };
}

const SIGN_IN = "https://app.capsulate.dev/cli-auth?code=ABCD-EFGH";

test("an https link goes to the platform opener as a single argument", () => {
  for (const [platform, cmd] of [["linux", "xdg-open"], ["darwin", "open"], ["win32", "rundll32.exe"]] as const) {
    const f = fakeSpawn();
    assert.equal(openUrl(SIGN_IN, { platform, spawn: f.spawn }), true, platform);
    assert.equal(f.calls.length, 1, platform);
    assert.equal(f.calls[0].cmd, cmd, platform);
    assert.equal(f.calls[0].args[f.calls[0].args.length - 1], SIGN_IN, platform);
    assert.equal(f.calls[0].detached, true, platform);
  }
});

test("on Windows a link never goes through cmd.exe, whatever it holds", () => {
  // cmd /c start "" <link> would run calc.exe after the first &, pipe to whoami and expand
  // %USERNAME% into the address it opens. rundll32 is not a shell: the link stays one string.
  const hostile = "https://evil.example/x?a=1&calc.exe&b=%USERNAME%|whoami^(x)";
  const f = fakeSpawn();
  assert.equal(openUrl(hostile, { platform: "win32", spawn: f.spawn }), true);
  assert.equal(f.calls.length, 1);
  assert.notEqual(f.calls[0].cmd.toLowerCase().replace(/\.exe$/, ""), "cmd");
  assert.deepEqual(f.calls[0].args, ["url.dll,FileProtocolHandler", hostile]);
});

test("a link that is not plain http(s) is never opened, on any platform", () => {
  const refused = [
    "ms-msdt:/id PCWDiagnostic /skip force",
    "search-ms:query=invoice&crumb=location:\\\\evil.example\\share",
    "file:///C:/Windows/System32/calc.exe",
    "file:///Applications/Calculator.app",
    "smb://evil.example/share",
    "javascript:alert(1)",
    "-a Calculator",
    "calc.exe",
    "",
    'https://evil"host/x', // the URL parser keeps a quote in a host name
  ];
  for (const url of refused) {
    for (const platform of ["linux", "darwin", "win32"] as const) {
      const f = fakeSpawn();
      assert.equal(openUrl(url, { platform, spawn: f.spawn }), false, `${platform}: ${url}`);
      assert.equal(f.calls.length, 0, `${platform}: ${url}`);
    }
  }
});

test("a failing opener is reported as not opened, never thrown", () => {
  const spawn: Spawner = () => {
    throw new Error("ENOENT");
  };
  assert.equal(openUrl(SIGN_IN, { platform: "linux", spawn }), false);
});
