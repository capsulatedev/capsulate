// The computer_20251124 tool on a fake capsule, and the key names both tool forms share.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CapsulateComputerTool20251124, COMPUTER_20251124_BETA } from "./legacy.js";
import { CURRENT_IMAGE_LIMITS } from "./computer.js";
import { normalizeChord, normalizeKeyText, normalizeModifiers } from "./keys.js";
import { fakeCapsule } from "./fake.test.helper.js";

const call = (input: Record<string, unknown>) => ({ id: "toolu_x", input });

test("the tool definition carries the screenshot size, which fits the older models' limits by default", async () => {
  const { capsule } = await fakeCapsule({ width: 1920, height: 1080, cursor: { x: 0, y: 0 } });
  const tool = new CapsulateComputerTool20251124(capsule, { enableZoom: true });
  const def = await tool.definition();
  assert.equal(COMPUTER_20251124_BETA, "computer-use-2025-11-24");
  assert.equal(def.type, "computer_20251124");
  assert.equal(def.name, "computer");
  assert.equal(def.enable_zoom, true);
  assert.ok(def.display_width_px <= 1568 && def.display_width_px * def.display_height_px <= 1_150_000, JSON.stringify(def));

  const modern = new CapsulateComputerTool20251124(capsule, { imageLimits: CURRENT_IMAGE_LIMITS });
  assert.deepEqual(
    [(await modern.definition()).display_width_px, (await modern.definition()).display_height_px],
    [1920, 1080],
  );
});

test("actions run on the capsule and answer like the reference loop: an image, OK, the cursor", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 3, y: 4 } });
  const tool = new CapsulateComputerTool20251124(capsule);

  const shot = await tool.toolResult(call({ action: "screenshot" }));
  assert.equal(shot.tool_use_id, "toolu_x");
  assert.deepEqual((shot.content as any[])[0].source, { type: "base64", media_type: "image/png", data: "SU1BR0U=" });

  assert.deepEqual((await tool.toolResult(call({ action: "left_click", coordinate: [10, 20] }))).content, [{ type: "text", text: "OK" }]);
  await tool.toolResult(call({ action: "right_click", coordinate: [11, 21] }));
  await tool.toolResult(call({ action: "double_click", coordinate: [12, 22] }));
  await tool.toolResult(call({ action: "type", text: "hi" }));
  await tool.toolResult(call({ action: "key", text: "Return" }));
  await tool.toolResult(call({ action: "scroll", coordinate: [5, 5], scroll_direction: "up", scroll_amount: 2 }));
  await tool.toolResult(call({ action: "left_click_drag", start_coordinate: [1, 1], coordinate: [9, 9] }));
  await tool.toolResult(call({ action: "mouse_move", coordinate: [8, 8] }));
  await tool.toolResult(call({ action: "wait", duration: 0 }));
  const pos = await tool.toolResult(call({ action: "cursor_position" }));
  assert.deepEqual(pos.content, [{ type: "text", text: "X=3,Y=4" }]);

  assert.deepEqual(
    calls.filter((c) => !/\/screen(shot)?$/.test(c.path)).map((c) => c.path.replace("/sessions/c1/", "")),
    ["click", "click", "click", "type", "key", "scroll", "drag", "move"],
  );
});

test("what the capsule cannot do comes back as an error result; zoom only when enabled", async () => {
  const { capsule, calls } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const tool = new CapsulateComputerTool20251124(capsule);
  for (const action of ["triple_click", "left_mouse_down", "left_mouse_up", "hold_key", "zoom", "dance", undefined]) {
    const r = await tool.toolResult(call({ action, coordinate: [1, 1], region: [0, 0, 10, 10], text: "a", duration: 1 }));
    assert.equal(r.is_error, true, String(action));
    assert.ok(Array.isArray(r.content) && (r.content[0] as any).text.length > 10);
  }
  assert.equal(calls.filter((c) => !/\/screen$/.test(c.path)).length, 0, "nothing ran");
  const bad = await tool.toolResult(call({ action: "left_click", coordinate: [1, 1], text: "ctrl" }));
  assert.match((bad.content as any[])[0].text, /Holding ctrl during left_click is not supported/);
});

test("key names: xdotool names pass, common spellings are mapped, the rest is refused", () => {
  assert.equal(normalizeChord("Return"), "Return");
  assert.equal(normalizeChord("enter"), "Return");
  assert.equal(normalizeChord("ESC"), "Escape");
  assert.equal(normalizeChord("PageDown"), "Page_Down");
  assert.equal(normalizeChord("ctrl+PgUp"), "ctrl+Page_Up");
  assert.equal(normalizeChord("Control+Alt+Delete"), "ctrl+alt+Delete");
  assert.equal(normalizeChord("command+shift+4"), "super+shift+4");
  assert.equal(normalizeChord("alt+F4"), "alt+F4");
  assert.equal(normalizeChord("f12"), "F12");
  assert.equal(normalizeChord("ctrl++"), "ctrl+plus");
  assert.equal(normalizeChord("ctrl+-"), "ctrl+minus");
  assert.equal(normalizeChord("ctrl+/"), "ctrl+slash");
  assert.equal(normalizeChord("BackSpace"), "BackSpace");
  assert.equal(normalizeChord("Page_Down"), "Page_Down");
  assert.equal(normalizeChord("KP_Enter"), "KP_Enter");
  assert.deepEqual(normalizeKeyText("  Tab   shift+Tab "), ["Tab", "shift+Tab"]);
  assert.throws(() => normalizeChord("ctrl+"), /not a valid chord/);
  assert.throws(() => normalizeChord(""), /empty/);
  assert.throws(() => normalizeChord("é"), /not a key name/);
  assert.throws(() => normalizeChord("$(reboot)"), /not a key name/);
  assert.deepEqual(normalizeModifiers(" shift+Ctrl "), ["shift", "ctrl"]);
  assert.deepEqual(normalizeModifiers(null), []);
});

test("driver options next to a ready-made CapsuleComputer are refused rather than dropped", async () => {
  const { capsule } = await fakeCapsule({ width: 1280, height: 800, cursor: { x: 0, y: 0 } });
  const { CapsuleComputer } = await import("./computer.js");
  const { CapsulateComputerToolset } = await import("./toolset.js");
  const driver = new CapsuleComputer(capsule);
  assert.throws(() => new CapsulateComputerTool20251124(driver, { format: "jpeg" }), /Give the driver options to the CapsuleComputer/);
  assert.throws(() => new CapsulateComputerToolset(driver, { confirm: () => true, maxWaitSeconds: 5 }), /Give the driver options/);
  new CapsulateComputerTool20251124(driver, { enableZoom: true });
  const r = await new CapsulateComputerTool20251124(driver).toolResult(call({ action: "toString" }));
  assert.match((r.content as any[])[0].text, /Unknown action "toString"/);
});
