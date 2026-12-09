// CapsuleComputer over a fake capsule: what each member sends to the capsule, how points and images are scaled, and
// what the model reads when an action cannot run as asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CapsuleComputer, ComputerActionError, CURRENT_IMAGE_LIMITS, LEGACY_IMAGE_LIMITS, chunkUtf8, fitScale } from "./computer.js";
import { fakeCapsule, humanInControl } from "./fake.test.helper.js";

const inputs = <T extends { path: string }>(calls: T[]) => calls.filter((c) => !/\/(screen|screenshot|control)$/.test(c.path));

test("fitScale keeps a 1280x800 or 1080p screen whole and shrinks 4K to the model's limits", () => {
  assert.equal(fitScale(1280, 800, CURRENT_IMAGE_LIMITS), 1);
  assert.equal(fitScale(1920, 1080, CURRENT_IMAGE_LIMITS), 1);
  const s = fitScale(3840, 2160, CURRENT_IMAGE_LIMITS);
  const w = Math.round(3840 * s);
  const h = Math.round(2160 * s);
  assert.ok(Math.max(w, h) <= 2576 && Math.ceil(w / 28) * Math.ceil(h / 28) <= 4784, `${w}x${h}`);
  assert.ok(Math.ceil(w / 28) * Math.ceil(h / 28) > 4600, "it shrinks no more than it has to");
  const l = fitScale(1920, 1080, LEGACY_IMAGE_LIMITS);
  assert.ok(Math.round(1920 * l) <= 1568 && Math.round(1920 * l) * Math.round(1080 * l) <= 1_150_000);
});

test("a screenshot of a screen that fits is the bare request, and its size is the coordinate space", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 5, y: 6 } });
  const c = new CapsuleComputer(capsule);
  const img = await c.screenshot();
  assert.deepEqual(img, { data: "SU1BR0U=", mediaType: "image/png", width: 1280, height: 800 });
  assert.deepEqual(calls.map((x) => x.path), ["/sessions/c1/screen", "/sessions/c1/screenshot"]);
  assert.deepEqual(calls[1]!.body, { sessionId: "c1" });
  await c.click("left", 1, [640, 400]);
  assert.deepEqual(inputs(calls)[0]!.body, { sessionId: "c1", x: 640, y: 400, button: "left", count: 1 });
});

test("on a 4K screen the screenshot is shrunk and every point is mapped back to the display", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 3840, height: 2160, cursor: { x: 3839, y: 0 } });
  const c = new CapsuleComputer(capsule, { format: "jpeg", quality: 60 });
  const img = await c.screenshot();
  const shot = calls.find((x) => x.path.endsWith("/screenshot"))!;
  assert.equal(shot.body.format, "jpeg");
  assert.equal(shot.body.quality, 60);
  assert.ok(shot.body.scale > 0.6 && shot.body.scale < 0.7, String(shot.body.scale));
  assert.equal(img.mediaType, "image/jpeg");
  assert.deepEqual(await c.screenshotSize(), { width: img.width, height: img.height });

  await c.click("left", 1, [img.width / 2, img.height / 2]);
  const click = inputs(calls)[0]!.body;
  assert.ok(Math.abs(click.x - 1920) <= 2 && Math.abs(click.y - 1080) <= 2, JSON.stringify(click));

  const pos = await c.cursorPosition();
  assert.deepEqual(pos, { x: img.width - 1, y: 0 });

  await assert.rejects(c.click("left", 1, [img.width, 10]), (e: Error) => {
    assert.ok(e instanceof ComputerActionError);
    assert.match(e.message, new RegExp(`outside the ${img.width}x${img.height} screenshot`));
    return true;
  });
  assert.equal(inputs(calls).length, 1, "a point outside the screenshot is refused, never clicked");
});

test("clicks: buttons, double click, the cursor when no point is given", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 100, y: 200 } });
  const c = new CapsuleComputer(capsule);
  await c.click("right", 1, [10, 20]);
  await c.click("middle", 1, [11, 21]);
  await c.click("left", 2, [12, 22]);
  await c.click("left", 1, undefined);
  await c.click("left", 1, null);
  assert.deepEqual(
    inputs(calls).map((x) => [x.body.button, x.body.count, x.body.x, x.body.y]),
    [["right", 1, 10, 20], ["middle", 1, 11, 21], ["left", 2, 12, 22], ["left", 1, 100, 200], ["left", 1, 100, 200]],
  );
});

test("a modifier held during a click, drag or scroll is refused with a way forward, and nothing is sent", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const c = new CapsuleComputer(capsule);
  await assert.rejects(c.click("left", 1, [5, 5], "shift"), /Holding shift during left_click is not supported.*key for shortcuts/);
  await assert.rejects(c.click("left", 2, [5, 5], "ctrl+shift"), /Holding ctrl\+shift during double_click/);
  await assert.rejects(c.drag([1, 1], [2, 2], "alt"), /during left_click_drag/);
  await assert.rejects(c.scroll("down", 3, [5, 5], "ctrl"), /during scroll/);
  await assert.rejects(c.click("left", 1, [5, 5], "hyper"), /"hyper" is not a modifier/);
  await c.click("left", 1, [5, 5], "");
  assert.equal(inputs(calls).length, 1, "only the click without a modifier ran");
});

test("drag, move and scroll go to their routes with display points", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 50, y: 60 } });
  const c = new CapsuleComputer(capsule);
  await c.drag([10, 20], [300, 400]);
  await c.mouseMove([7, 8]);
  await c.scroll("down", 3, [100, 100]);
  await c.scroll("up", 2, [100, 100]);
  await c.scroll("left", 4, undefined);
  await c.scroll("right", 1, [1, 1]);
  const got = inputs(calls);
  assert.deepEqual(got[0], { method: "POST", path: "/sessions/c1/drag", body: { sessionId: "c1", x1: 10, y1: 20, x2: 300, y2: 400, button: "left" } });
  assert.deepEqual(got[1]!.body, { sessionId: "c1", x: 7, y: 8 });
  assert.deepEqual(got.slice(2).map((x) => [x.body.x, x.body.y, x.body.dx, x.body.dy]), [
    [100, 100, 0, 3],
    [100, 100, 0, -2],
    [50, 60, -4, 0],
    [1, 1, 1, 0],
  ]);
  await assert.rejects(c.scroll("down", 0, [1, 1]), /scroll_amount must be a whole number of wheel clicks from 1 to 30/);
  await assert.rejects(c.scroll("down", 31, [1, 1]), /from 1 to 30/);
  await assert.rejects(c.scroll("sideways", 1, [1, 1]), /scroll_direction must be/);
  await assert.rejects(c.mouseMove([1]), /coordinate must be \[x, y\]/);
  assert.equal(inputs(calls).length, 6);
});

test("type sends long text in pieces the capsule accepts, never splitting a character", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const c = new CapsuleComputer(capsule);
  await c.type("a".repeat(9000));
  assert.deepEqual(inputs(calls).map((x) => x.body.text.length), [8192, 808]);

  const persian = "سلام دنیا ".repeat(900); // 2 bytes a letter, 1 a space
  const pieces = chunkUtf8(persian, 8192);
  assert.equal(pieces.join(""), persian);
  for (const p of pieces) assert.ok(new TextEncoder().encode(p).length <= 8192);
  assert.equal(chunkUtf8("😀😀", 5).join("|"), "😀|😀");
  await assert.rejects(c.type(42), /type needs text/);
});

test("key: names are normalized, repeat and space-separated chords are pressed in order, 16 tokens a request", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const c = new CapsuleComputer(capsule);
  await c.key("Enter");
  await c.key("cmd+c");
  await c.key("ctrl+shift+Esc");
  await c.key("Down Down Return");
  await c.key("Tab", 20);
  const keys = inputs(calls).map((x) => x.body.keys);
  assert.deepEqual(keys.slice(0, 4), [["Return"], ["super+c"], ["ctrl+shift+Escape"], ["Down", "Down", "Return"]]);
  assert.deepEqual(keys.slice(4).map((k: string[]) => k.length), [16, 4]);
  await assert.rejects(c.key("ctrl+ü"), /"ü" is not a key name/);
  await assert.rejects(c.key("Tab", 0), /repeat must be a whole number from 1 to 100/);
  await assert.rejects(c.key("Tab", 101), /from 1 to 100/);
  assert.equal(inputs(calls).length, 6);
});

test("zoom captures a region at full resolution, shrunk only to the screenshot size", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 3840, height: 2160, cursor: { x: 0, y: 0 } });
  const c = new CapsuleComputer(capsule);
  const { width: sw, height: sh } = await c.screenshotSize();
  const small = await c.zoom([0, 0, sw / 4, sh / 4]);
  const smallReq = calls.filter((x) => x.path.endsWith("/screenshot")).at(-1)!.body;
  assert.equal(smallReq.x, 0);
  assert.equal(smallReq.y, 0);
  assert.ok(Math.abs(smallReq.w - 960) <= 2 && Math.abs(smallReq.h - 540) <= 2, JSON.stringify(smallReq));
  assert.equal(smallReq.scale, undefined, "a region smaller than a screenshot comes at full resolution");
  assert.equal(small.width, smallReq.w);

  const whole = await c.zoom([0, 0, sw, sh]);
  const wholeReq = calls.filter((x) => x.path.endsWith("/screenshot")).at(-1)!.body;
  assert.ok(wholeReq.scale < 1);
  assert.ok(whole.width <= sw && whole.height <= sh);

  await assert.rejects(c.zoom([10, 10, 5, 20]), /not inside the .* screenshot/);
  await assert.rejects(c.zoom([0, 0, sw + 1, 10]), /not inside/);
  await assert.rejects(c.zoom("everything"), /zoom needs region/);
});

test("a display that changes size is measured again before the next screenshot is returned", async () => {
  const { capsule, desk } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const c = new CapsuleComputer(capsule);
  assert.equal((await c.screenshot()).width, 1280);
  desk.width = 1920;
  desk.height = 1080;
  const img = await c.screenshot();
  assert.deepEqual([img.width, img.height], [1920, 1080]);
  assert.deepEqual(await c.screenshotSize(), { width: 1920, height: 1080 });
});

test("wait is bounded and can be cancelled", async () => {
  const { capsule } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const c = new CapsuleComputer(capsule, { maxWaitSeconds: 2 });
  await c.wait(0.01);
  await assert.rejects(c.wait(3), /duration must be from 0 to 2 seconds/);
  const ac = new AbortController();
  const p = c.wait(1.5, ac.signal);
  ac.abort();
  await assert.rejects(p, /cancelled/);
});

test("a person driving the screen: the model is told so, or the driver waits for the handback and tries again", async () => {
  let refuse = 1;
  const { capsule, calls } = await fakeCapsule({
    width: 1280,
    height: 800,
    cursor: { x: 0, y: 0 },
    override: (path) => {
      if (path === "/sessions/c1/click" && refuse > 0) {
        refuse--;
        return humanInControl;
      }
      if (path === "/sessions/c1/control") return { status: 200, body: { state: "free", version: 7 } };
      return undefined;
    },
  });
  await assert.rejects(new CapsuleComputer(capsule).click("left", 1, [1, 1]), /A person is driving this capsule's screen/);

  refuse = 1;
  const patient = new CapsuleComputer(capsule, { waitForHandbackMs: 1000 });
  await patient.click("left", 1, [1, 1]);
  assert.deepEqual(calls.filter((x) => x.path.endsWith("/click")).length, 3, "refused, refused, then run after the handback");
});

test("a capsule without a screen says computer use needs a desktop template", async () => {
  const { capsule } = await fakeCapsule({
    width: 0,
    height: 0,
    cursor: { x: 0, y: 0 },
    override: (path) => (path === "/sessions/c1/screen" ? { status: 409, body: { error: "not_desktop", message: "headless capsule" } } : undefined),
  });
  await assert.rejects(new CapsuleComputer(capsule).screenshot(), /refused the action \(409\).*needs an active desktop capsule/);
});

test("review fixes: Windows sideways scroll, a cap on key presses, prototype names, a screen too big to fit", async () => {
  const win = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 }, template: "windows-server-2022-desktop" });
  const w = new CapsuleComputer(win.capsule);
  await assert.rejects(w.scroll("right", 3, [10, 10]), /Scrolling left or right is not supported on Windows capsules yet/);
  await w.scroll("down", 3, [10, 10]);
  assert.deepEqual(win.calls.filter((c) => c.path.endsWith("/scroll")).map((c) => [c.body.dx, c.body.dy]), [[0, 3]]);
  await new CapsuleComputer(win.capsule, { os: "linux" }).scroll("left", 1, [10, 10]);

  const lin = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const c = new CapsuleComputer(lin.capsule);
  await assert.rejects(c.key("Down ".repeat(30), 10), /That is 300 key presses in one call; send at most 200/);
  await assert.rejects(c.click("left", 1, [1, 1], "constructor"), /"constructor" is not a modifier/);
  await c.key("toString"); // a plain token, not Object.prototype.toString
  assert.deepEqual(lin.calls.at(-1)!.body.keys, ["toString"]);
  assert.equal(lin.calls.filter((x) => /\/(key|click)$/.test(x.path)).length, 1, "nothing else ran");

  assert.throws(() => fitScale(16384, 9216, LEGACY_IMAGE_LIMITS), /does not fit the model's image limits even at a tenth/);
});

test("review fixes: a cancelled or failed handback wait leaves the person-driving answer, and no retry runs", async () => {
  const { capsule, calls } = await fakeCapsule({
    width: 1280,
    height: 800,
    cursor: { x: 0, y: 0 },
    override: (path) => {
      if (path === "/sessions/c1/click") return humanInControl;
      if (path === "/sessions/c1/control") return { status: 500, body: { message: "boom" } };
      return undefined;
    },
  });
  const c = new CapsuleComputer(capsule, { waitForHandbackMs: 60_000 });
  await assert.rejects(c.click("left", 1, [1, 1]), /A person is driving this capsule's screen/);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(c.click("left", 1, [1, 1], null, ac.signal), /cancelled/);
  assert.equal(calls.filter((x) => x.path.endsWith("/click")).length, 1);
});

test("review fixes: reading the cursor notices a resized display, so later points use the new size", async () => {
  const { capsule, calls, desk } = await fakeCapsule({ width: 3840, height: 2160, cursor: { x: 0, y: 0 } });
  const c = new CapsuleComputer(capsule);
  const before = await c.screenshotSize();
  assert.ok(before.width < 3840);
  desk.width = 1280;
  desk.height = 800;
  await c.cursorPosition();
  assert.deepEqual(await c.screenshotSize(), { width: 1280, height: 800 });
  await c.click("left", 1, [1279, 799]);
  assert.deepEqual([calls.at(-1)!.body.x, calls.at(-1)!.body.y], [1279, 799]);
});
