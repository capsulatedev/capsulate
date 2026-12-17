// Phase LCU — SDK tests for the live shared screen calls, over a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate, CapsulateError } from "./index.js";

type Call = { method: string; path: string; query: URLSearchParams; body: unknown };

function fakeApi(handler: (c: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const call: Call = {
      method: init?.method || "GET",
      path: u.pathname.replace(/^\/api\/v1/, ""),
      query: u.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  return { cap, calls };
}

const ctl = (state: string, version: number, extra: Record<string, unknown> = {}) => ({
  sessionId: "sess-1",
  state,
  since: "2026-10-08T22:00:00Z",
  version,
  ...extra,
});

test("handoff hands the screen over and waits until the person hands it back", async () => {
  let waits = 0;
  const { cap, calls } = fakeApi((c) => {
    if (c.path === "/sessions/sess-1/control/handoff") return { body: ctl("human", 4, { handoff: true, note: (c.body as any).note }) };
    if (c.path === "/sessions/sess-1/control") return { body: ctl("human", 4, { handoff: true }) };
    if (c.path === "/sessions/sess-1/control/wait") {
      waits++;
      if (waits === 1) return { body: { changed: false, control: ctl("human", 4, { handoff: true }) } };
      return { body: { changed: true, control: ctl("free", 5, { by: "owner", note: "Signed in" }) } };
    }
    return { status: 404, body: { error: "unexpected " + c.path } };
  });
  const r = await cap.capsules.handoff("sess-1", "Please sign in to GitHub", { timeoutMs: 60_000 });
  assert.equal(r.handedBack, true);
  assert.equal(r.note, "Signed in");
  assert.equal(r.control.state, "free");
  assert.deepEqual((calls[0]!.body as any).note, "Please sign in to GitHub");
  const wait = calls.find((c) => c.path.endsWith("/control/wait"))!;
  assert.equal(wait.query.get("version"), "4");
  assert.ok(Number(wait.query.get("timeout")) <= 25);
});

test("handoff passes notify and gives the one-tap link before the wait and in the result (FEAT-91)", async () => {
  const link = "https://app.example.test/live/sess-1?t=tok";
  const { cap, calls } = fakeApi((c) => {
    if (c.path === "/sessions/sess-1/control/handoff")
      return { body: ctl("human", 4, { handoff: true, link, linkExpiresAt: "2026-12-15T12:30:00Z", emailed: false }) };
    if (c.path === "/sessions/sess-1/control") return { body: ctl("free", 5) };
    return { status: 404, body: { error: "unexpected " + c.path } };
  });
  const seen: string[] = [];
  const r = await cap.capsules.handoff("sess-1", "Approve the payment", { notify: false, onHandoff: (h) => seen.push(h.link ?? "") });
  assert.deepEqual(calls[0]!.body, { note: "Approve the payment", notify: false });
  assert.deepEqual(seen, [link]);
  assert.equal(r.handedBack, true);
  assert.equal(r.link, link);
  assert.equal(r.emailed, false);

  const r2 = await cap.capsules.handoff("sess-1", "Sign in", { wait: false });
  assert.deepEqual(calls.filter((x) => x.path.endsWith("/handoff"))[1]!.body, { note: "Sign in" });
  assert.equal(r2.handedBack, false);
  assert.equal(r2.link, link);
  assert.equal(r2.linkExpiresAt, "2026-12-15T12:30:00Z");
});

test("waitForHandback returns at once when nobody holds the screen", async () => {
  const { cap, calls } = fakeApi(() => ({ body: ctl("agent", 2) }));
  const r = await cap.capsules.waitForHandback("sess-1");
  assert.equal(r.handedBack, true);
  assert.equal(calls.length, 1);
});

test("waitForHandback gives up at its deadline", async () => {
  const { cap } = fakeApi((c) =>
    c.path.endsWith("/wait") ? { body: { changed: false, control: ctl("human", 7) } } : { body: ctl("human", 7) },
  );
  const r = await cap.capsules.waitForHandback("sess-1", { timeoutMs: 1 });
  assert.equal(r.handedBack, false);
  assert.equal(r.control.state, "human");
});

test("a refused AI input is recognisable", async () => {
  const { cap } = fakeApi(() => ({ status: 409, body: { error: "human_in_control", control: ctl("human", 3) } }));
  await assert.rejects(
    () => cap.capsules.click("sess-1", 1, 2),
    (e: unknown) => e instanceof CapsulateError && e.isHumanInControl,
  );
});

test("consoleLink, say and control calls hit the documented routes", async () => {
  const { cap, calls } = fakeApi((c) => {
    if (c.path.endsWith("/console-link")) return { body: { url: "https://app.example.test/live/sess-1?t=x", token: "x", mode: "view", expiresAt: "2026-10-09T02:00:00Z" } };
    if (c.path.endsWith("/say")) return { body: { ok: true } };
    return { body: ctl("agent", 1) };
  });
  const link = await cap.capsules.consoleLink("sess-1", { mode: "view", ttlSec: 600 });
  assert.equal(link.mode, "view");
  await cap.capsules.say("sess-1", "Opening the browser");
  await cap.capsules.takeControl("sess-1");
  await cap.capsules.releaseControl("sess-1", { note: "done" });
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    [
      "POST /sessions/sess-1/console-link",
      "POST /sessions/sess-1/say",
      "POST /sessions/sess-1/control/take",
      "POST /sessions/sess-1/control/release",
    ],
  );
  assert.deepEqual(calls[0]!.body, { mode: "view", ttlSec: 600 });
  assert.deepEqual(calls[1]!.body, { text: "Opening the browser" });
});

// Phase HYB: visible mode, and run with PowerShell (Windows).
test("setVisible posts the switch and returns the control state", async () => {
  const { cap, calls } = fakeApi((c) => {
    if (c.path === "/sessions/sess-1/control/visible") return { body: ctl("free", 5, { visible: (c.body as any).visible }) };
    return { status: 404, body: { error: "unexpected " + c.path } };
  });
  const on = await cap.capsules.setVisible("sess-1", true);
  assert.equal(on.visible, true);
  const [call] = calls;
  assert.equal(call?.method, "POST");
  assert.equal(call?.path, "/sessions/sess-1/control/visible");
  assert.deepEqual(call?.body, { visible: true });
});

// Decision 55: how carefully the AI checks, and drags along a path.
test("setCare posts the setting and returns the control state", async () => {
  const { cap, calls } = fakeApi((c) => {
    if (c.path === "/sessions/sess-1/control/care") return { body: ctl("free", 6, { care: (c.body as any).care }) };
    return { status: 404, body: { error: "unexpected " + c.path } };
  });
  const st = await cap.capsules.setCare("sess-1", "quick");
  assert.equal(st.care, "quick");
  const [call] = calls;
  assert.equal(call?.method, "POST");
  assert.deepEqual(call?.body, { care: "quick" });
});

test("stroke drags along a path with its options; a plain drag is unchanged", async () => {
  const { cap, calls } = fakeApi(() => ({ body: { ok: true } }));
  const circle: Array<[number, number]> = [[600, 400], [685, 485], [600, 520], [515, 485], [480, 400], [515, 315], [600, 280], [685, 315]];
  await cap.capsules.stroke("sess-1", circle, { smooth: true, closed: true, button: "right", stepMs: 12 });
  const [s] = calls;
  assert.equal(s?.path, "/sessions/sess-1/drag");
  assert.deepEqual(s?.body, { sessionId: "sess-1", path: circle, smooth: true, closed: true, stepMs: 12, button: "right" });

  await cap.capsules.stroke("sess-1", [[1, 1], [9, 9]]);
  assert.deepEqual(calls[1]?.body, { sessionId: "sess-1", path: [[1, 1], [9, 9]], button: "left" });

  await cap.capsules.drag("sess-1", 1, 2, 3, 4, "right");
  const plain = calls[2]?.body as Record<string, unknown>;
  assert.equal(plain.path, undefined);
  assert.equal(plain.button, "right");
});

// FEAT-76: a pen stroke posts the profile as given; a screen without a pen answers 409 pen_unavailable.
test("pen posts a stroke and returns what was dropped; no pen is a typed error", async () => {
  const { cap, calls } = fakeApi((c) =>
    c.path === "/sessions/sess-2/pen"
      ? { status: 409, body: { error: "pen_unavailable", message: "This capsule takes no pen: Windows takes no pen yet" } }
      : { body: { ok: true, samples: 101, durationMs: 500, ignored: ["rotation"], reduced: ["tilt"] } },
  );
  const res = await cap.capsules.pen("sess-1", {
    path: [[100, 200.5], [400, 200]],
    pressure: [0.2, 1],
    taper: { in: 0.1, out: 0.2 },
    tiltX: 30,
    tool: "eraser",
    screenshot: true,
  });
  assert.equal(calls[0]?.path, "/sessions/sess-1/pen");
  assert.deepEqual(calls[0]?.body, {
    sessionId: "sess-1",
    path: [[100, 200.5], [400, 200]],
    pressure: [0.2, 1],
    taper: { in: 0.1, out: 0.2 },
    tiltX: 30,
    tool: "eraser",
    screenshot: true,
  });
  assert.deepEqual(res.ignored, ["rotation"]);

  await assert.rejects(cap.capsules.pen("sess-2", { samples: [{ x: 1, y: 1 }] }), (e: unknown) => {
    assert.ok(e instanceof CapsulateError);
    assert.equal((e as CapsulateError).status, 409);
    return true;
  });
});

// FEAT-90: a touch posts the gesture as given; a key hold posts holdMs; a screen without touch answers 409.
test("touch posts a gesture, key holds post holdMs, and no touch screen is a typed error", async () => {
  const { cap, calls } = fakeApi((c) =>
    c.path === "/sessions/sess-2/touch"
      ? { status: 409, body: { error: "touch_unavailable", message: "This capsule takes no touch: Windows takes no touch yet" } }
      : { body: { ok: true, contacts: 2, samples: 62, durationMs: 250 } },
  );
  const res = await cap.capsules.touch("sess-1", { gesture: "pinch", x: 640, y: 400, scale: 2, screenshot: true });
  assert.equal(calls[0]?.path, "/sessions/sess-1/touch");
  assert.deepEqual(calls[0]?.body, { sessionId: "sess-1", gesture: "pinch", x: 640, y: 400, scale: 2, screenshot: true });
  assert.equal(res.contacts, 2);

  await cap.capsules.key("sess-1", ["w"], { holdMs: 300 });
  assert.deepEqual(calls[1]?.body, { sessionId: "sess-1", keys: ["w"], holdMs: 300 });
  await cap.capsules.key("sess-1", ["Return"]);
  assert.deepEqual(calls[2]?.body, { sessionId: "sess-1", keys: ["Return"] });

  await assert.rejects(cap.capsules.touch("sess-2", { contacts: [{ path: [[1, 1]] }] }), (e: unknown) => {
    assert.ok(e instanceof CapsulateError);
    assert.equal((e as CapsulateError).status, 409);
    return true;
  });
});

// FEAT-88: a capture posts its options and decodes the WAV; play_to_mic sends bytes as base64; no sound is a 409.
test("captureAudio decodes the WAV, playToMic sends base64, and no sound is a typed error", async () => {
  const wav = "UklGRiQAAABXQVZF";
  const { cap, calls } = fakeApi((c) =>
    c.path === "/sessions/sess-2/audio/capture"
      ? { status: 409, body: { error: "sound_unavailable", message: "This capsule has no sound: sound is not switched on" } }
      : c.path.endsWith("/audio/capture")
        ? { body: { ok: true, format: "wav", rate: 16000, channels: 1, from: "last", durationMs: 2000, peakDb: -12, rmsDb: -20, silent: false, audio: wav } }
        : { body: { ok: true, durationMs: 1500, waited: false } },
  );
  const res = await cap.capsules.captureAudio("sess-1", { seconds: 2, from: "last" });
  assert.equal(calls[0]?.path, "/sessions/sess-1/audio/capture");
  assert.deepEqual(calls[0]?.body, { sessionId: "sess-1", seconds: 2, from: "last" });
  assert.equal(res.silent, false);
  assert.deepEqual(Array.from(res.bytes ?? []).slice(0, 4), [0x52, 0x49, 0x46, 0x46]); // "RIFF"

  const played = await cap.capsules.playToMic("sess-1", new Uint8Array([0x52, 0x49, 0x46, 0x46]), { wait: false });
  assert.equal(calls[1]?.path, "/sessions/sess-1/audio/play_to_mic");
  assert.deepEqual(calls[1]?.body, { sessionId: "sess-1", audio: "UklGRg==", wait: false });
  assert.equal(played.durationMs, 1500);
  await cap.capsules.playToMic("sess-1", "UklGRg==");
  assert.deepEqual(calls[2]?.body, { sessionId: "sess-1", audio: "UklGRg==" });

  await assert.rejects(cap.capsules.captureAudio("sess-2", { seconds: 1 }), (e: unknown) => {
    assert.ok(e instanceof CapsulateError);
    assert.equal((e as CapsulateError).status, 409);
    return true;
  });
});

test("run with powershell sends a PowerShell -Command argv (the agent's fast route on Windows)", async () => {
  const { cap, calls } = fakeApi(() => ({ body: { exitCode: 0, stdout: "ok", stderr: "", timedOut: false, durationMs: 300 } }));
  await cap.capsules.run("sess-1", "Get-ChildItem C:\\Users\\Public", { lang: "powershell", cwd: "C:\\Users\\Public" });
  const [call] = calls;
  const body = call?.body as { cmd: string[]; cwd: string };
  assert.equal(call?.path, "/sessions/sess-1/exec");
  assert.deepEqual(body.cmd, ["powershell.exe", "-NoProfile", "-Command", "Get-ChildItem C:\\Users\\Public"]);
  assert.equal(body.cwd, "C:\\Users\\Public");
});

test("ask sends the question and answers, gives the link first and waits for the tap (FEAT-91)", async () => {
  let waits = 0;
  const base = { askId: "ask-1", sessionId: "sess-1", question: "Ship it?", options: ["Yes", "No"], createdAt: "t", expiresAt: "t" };
  const { cap, calls } = fakeApi((c) => {
    if (c.path === "/sessions/sess-1/ask") return { body: { ...base, status: "open", link: "https://x/answer?t=a.b", emailed: true } };
    if (c.path === "/sessions/sess-1/ask/ask-1") return { body: { ...base, status: "open" } };
    if (c.path === "/sessions/sess-1/ask/ask-1/wait") {
      waits++;
      if (waits === 1) return { body: { changed: false, ask: { ...base, status: "open" } } };
      return { body: { changed: true, ask: { ...base, status: "answered", answer: "Yes", answeredBy: "link" } } };
    }
    return { status: 404, body: { error: "unexpected " + c.path } };
  });
  const links: string[] = [];
  const r = await cap.capsules.ask("sess-1", "Ship it?", ["Yes", "No"], { ttlSec: 600, onAsk: (a) => links.push(a.link ?? "") });
  assert.deepEqual(calls[0]!.body, { question: "Ship it?", options: ["Yes", "No"], ttlSec: 600 });
  assert.deepEqual(links, ["https://x/answer?t=a.b"]);
  assert.equal(r.status, "answered");
  assert.equal(r.answer, "Yes");
  assert.equal(r.link, "https://x/answer?t=a.b");
  assert.equal(r.emailed, true);
  const wait = calls.find((c) => c.path.endsWith("/wait"))!;
  assert.ok(Number(wait.query.get("timeout")) <= 25);

  const open = await cap.capsules.ask("sess-1", "Ship it?", ["Yes", "No"], { wait: false, notify: false });
  assert.equal(open.status, "open");
  assert.deepEqual(calls.filter((c) => c.path === "/sessions/sess-1/ask")[1]!.body, { question: "Ship it?", options: ["Yes", "No"], notify: false });
});
