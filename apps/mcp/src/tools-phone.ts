// FEAT-44: the phone of an Android capsule. One tool, capsulate_phone, so the tool list stays short: every action
// goes to the phone itself (surface "android") in the phone's own pixels, never to the Linux screen around it.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Capsulate, ElementSelector, InputResult, ScreenshotResult } from "@capsulate/sdk";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type Result = { content: Content[]; isError?: boolean };

export interface PhoneKit {
  server: McpServer;
  cap: Capsulate;
  ok: (data: unknown) => { content: Array<{ type: "text"; text: string }>; isError?: boolean };
  err: (e: unknown) => { content: Array<{ type: "text"; text: string }>; isError?: boolean };
}

export const PHONE_ACTIONS = [
  "screenshot",
  "tap",
  "long_press",
  "swipe",
  "scroll",
  "type",
  "key",
  "back",
  "home",
  "recents",
  "ui_tree",
  "find",
  "wait",
  "tap_element",
  "element",
  "info",
  "screen_size",
] as const;
export type PhoneAction = (typeof PHONE_ACTIONS)[number];

export const SCREEN_PRESETS = ["phone", "phone-large", "tablet", "tablet-landscape"] as const;

const ELEMENT_ACTIONS = ["invoke", "set_value", "clear", "toggle", "select", "focus", "expand", "scroll_into_view"] as const;

export const PHONE_INSTRUCTIONS =
  "Android capsules (template android-14-desktop) carry a phone. Drive it with capsulate_phone: screenshot to see it, ui_tree or find to read its elements (name also matches an Android resource id), tap_element or tap to touch, type for any script, key or back, home, recents for the buttons. Coordinates are the phone's own pixels (720x1280 unless info says otherwise).";

export interface PhoneArgs {
  sessionId: string;
  action: PhoneAction;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  path?: Array<[number, number]>;
  hold?: boolean;
  count?: number;
  dx?: number;
  dy?: number;
  text?: string;
  keys?: string[];
  selector?: ElementSelector;
  elementAction?: (typeof ELEMENT_ACTIONS)[number];
  value?: string;
  index?: number;
  timeoutMs?: number;
  maxDepth?: number;
  format?: "png" | "jpeg";
  scale?: number;
  preset?: (typeof SCREEN_PRESETS)[number];
  width?: number;
  height?: number;
  dpi?: number;
  screenshot?: boolean;
  screenshotDelayMs?: number;
}

// missing names the fields an action needs and did not get, so the model hears what to send instead of a 400.
export function missing(a: PhoneArgs): string[] {
  const need: Partial<Record<PhoneAction, Array<keyof PhoneArgs>>> = {
    tap: ["x", "y"],
    long_press: ["x", "y"],
    scroll: ["x", "y"],
    type: ["text"],
    key: ["keys"],
    find: ["selector"],
    wait: ["selector"],
    tap_element: ["selector"],
    element: ["selector", "elementAction"],
  };
  const out: string[] = (need[a.action] ?? []).filter((k) => a[k] === undefined);
  if (a.action === "swipe" && !a.path) {
    for (const k of ["x", "y", "x2", "y2"] as const) if (a[k] === undefined) out.push(k);
  }
  if (a.action === "key" && a.keys && a.keys.length === 0) out.push("keys");
  if (a.action === "screen_size" && !a.preset && (a.width === undefined || a.height === undefined)) {
    out.push("preset (or width and height)");
  }
  return out;
}

function image(s: ScreenshotResult): Content {
  return { type: "image", data: s.imageB64 ?? "", mimeType: s.format === "jpeg" ? "image/jpeg" : "image/png" };
}

function done(r: InputResult, msg: string): Result {
  const img = r.screenshot?.imageB64;
  const content: Content[] = [{ type: "text", text: msg }];
  if (img) content.push({ type: "image", data: img, mimeType: "image/png" });
  return { content };
}

// run performs one phone action. Kept apart from the registration so the tests drive it with a fake phone.
export async function run(cap: Capsulate, a: PhoneArgs, ok: PhoneKit["ok"]): Promise<Result> {
  const gaps = missing(a);
  if (gaps.length) {
    return { content: [{ type: "text", text: `The ${a.action} action needs ${gaps.join(", ")}.` }], isError: true };
  }
  const phone = cap.capsules.phone(a.sessionId);
  const shot = { screenshot: a.screenshot, screenshotDelayMs: a.screenshotDelayMs };
  switch (a.action) {
    case "screenshot": {
      const s = await phone.screenshot({ format: a.format, scale: a.scale });
      const note = `${s.width ?? "?"}x${s.height ?? "?"} of the phone${a.scale && a.scale !== 1 ? `: a point (x, y) in the image is (x / ${a.scale}, y / ${a.scale}) on the phone` : ": image pixels are phone pixels"}.`;
      return { content: [image(s), { type: "text", text: note }] };
    }
    case "tap":
      return done(await phone.tap(a.x!, a.y!, { count: a.count, ...shot }), `tapped (${a.x}, ${a.y})${a.count && a.count > 1 ? ` ${a.count} times` : ""}`);
    case "long_press":
      return done(await phone.longPress(a.x!, a.y!, shot), `held (${a.x}, ${a.y})`);
    case "swipe":
      if (a.path) {
        return done(await phone.stroke(a.path, { hold: a.hold, ...shot }), `swiped through ${a.path.length} points`);
      }
      return done(await phone.swipe(a.x!, a.y!, a.x2!, a.y2!, { hold: a.hold, ...shot }), `swiped (${a.x}, ${a.y}) to (${a.x2}, ${a.y2})`);
    case "scroll":
      return done(await phone.scroll(a.x!, a.y!, a.dx ?? 0, a.dy ?? 0, shot), `scrolled (${a.dx ?? 0}, ${a.dy ?? 0}) at (${a.x}, ${a.y})`);
    case "type":
      return done(await phone.type(a.text!, shot), `typed ${a.text!.length} characters`);
    case "key":
      return done(await phone.key(a.keys!, shot), `pressed ${a.keys!.join(", ")}`);
    case "back":
    case "home":
    case "recents":
      return done(await phone.key([a.action], shot), `pressed ${a.action}`);
    case "ui_tree":
      return ok(await phone.uiTree({ maxDepth: a.maxDepth, interesting: true }));
    case "find":
      return ok(await phone.findElement(a.selector!));
    case "wait":
      return ok(await phone.waitElement(a.selector!, { timeoutMs: a.timeoutMs }));
    case "tap_element": {
      const el = await phone.tapElement(a.selector!, { waitMs: a.timeoutMs });
      return ok({ tapped: el });
    }
    case "element":
      return ok(await phone.elementAction(a.elementAction!, a.selector!, { value: a.value, index: a.index }));
    case "info":
      return ok(await phone.screenInfo());
    case "screen_size": {
      const r = await phone.setScreen(a.preset ?? { width: a.width!, height: a.height!, dpi: a.dpi });
      const note = r.changed
        ? `The phone's screen is now ${r.width}x${r.height} at ${r.dpi} dpi${r.preset ? ` (${r.preset})` : ""}, after ${(r.tookMs / 1000).toFixed(1)} s: coordinates are in the new size.`
        : `The phone's screen already was ${r.width}x${r.height} at ${r.dpi} dpi: nothing changed.`;
      return { content: [{ type: "text", text: note }] };
    }
  }
}

export function registerPhoneTools(t: PhoneKit) {
  const { server, cap, ok, err } = t;
  server.registerTool(
    "capsulate_phone",
    {
      title: "Drive the phone of an Android capsule",
      description:
        "Act on the phone of an Android capsule, in the phone's own pixels. screenshot (format, scale) returns the image; tap {x, y, count}; long_press {x, y}; swipe {x, y, x2, y2} or {path: [[x, y], ...]}, hold presses first (moves an icon); scroll {x, y, dy} (dy > 0 shows what is below); type {text} into the focused field, any script; key {keys: ['enter'] or ['ctrl+a']}; back, home, recents; ui_tree; find, wait (timeoutMs) and tap_element by selector {role, name, text, exact, state}, where name also matches a resource id such as 'com.android.settings:id/search'; element {selector, elementAction: set_value, clear, invoke, toggle, select, focus, expand or scroll_into_view, value}; info gives the screen size and the app in front; screen_size {preset: phone, phone-large, tablet or tablet-landscape} or {width, height, dpi} changes the phone's screen size (a few seconds, then every coordinate is in the new size). On a capsule without a phone it fails and never touches the desktop.",
      inputSchema: {
        sessionId: z.string(),
        action: z.enum(PHONE_ACTIONS),
        x: z.number().optional(),
        y: z.number().optional(),
        x2: z.number().optional(),
        y2: z.number().optional(),
        path: z.array(z.tuple([z.number(), z.number()])).min(2).max(1000).optional().describe("[[x, y], ...] in phone pixels"),
        hold: z.boolean().optional().describe("swipe: press and hold before moving"),
        count: z.number().int().min(1).max(3).optional().describe("tap: how many taps"),
        dx: z.number().optional(),
        dy: z.number().optional(),
        text: z.string().optional().describe("type: the text"),
        keys: z.array(z.string()).optional().describe("key: keys or chords pressed in order"),
        selector: z
          .object({
            role: z.string().optional().describe("button, text, input, checkbox, switch, image, list, panel"),
            name: z.string().optional().describe("Text, description, hint or resource id"),
            text: z.string().optional().describe("Match the name or the value"),
            exact: z.boolean().optional(),
            state: z.string().optional().describe("enabled, focused, checked, selected, scrollable"),
          })
          .optional(),
        elementAction: z.enum(ELEMENT_ACTIONS).optional(),
        value: z.string().optional().describe("element set_value: the text"),
        index: z.number().int().min(0).optional().describe("Which match, when several do"),
        timeoutMs: z.number().int().min(0).max(60000).optional(),
        maxDepth: z.number().int().min(1).max(60).optional(),
        format: z.enum(["png", "jpeg"]).optional(),
        scale: z.number().min(0.1).max(1).optional(),
        preset: z.enum(SCREEN_PRESETS).optional().describe("screen_size: phone 720x1280, phone-large 1080x2400, tablet 1600x2560, tablet-landscape 2560x1600"),
        width: z.number().int().min(320).max(2560).optional().describe("screen_size: even pixels"),
        height: z.number().int().min(320).max(2560).optional().describe("screen_size: even pixels"),
        dpi: z.number().int().min(120).max(640).optional().describe("screen_size: density, default 320"),
        screenshot: z.boolean().optional().describe("Return a screenshot of the phone after the action"),
        screenshotDelayMs: z.number().optional(),
      },
    },
    async (a) => {
      try {
        return (await run(cap, a as PhoneArgs, ok)) as Result;
      } catch (e) {
        return err(e);
      }
    },
  );
}
