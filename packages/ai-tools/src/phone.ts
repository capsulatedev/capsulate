// FEAT-44: the phone of an Android capsule as one tool, capsulate_phone. Every action goes to the phone itself
// (surface "android", through the SDK's Phone) in the phone's own pixels, never to the Linux screen around it.

import { z } from "zod";
import type { Capsulate } from "@capsulate/sdk";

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

export const SCREEN_PRESETS = ["phone", "phone-large", "tablet", "tablet-landscape"] as const;

const ELEMENT_ACTIONS = ["invoke", "set_value", "clear", "toggle", "select", "focus", "expand", "scroll_into_view"] as const;

export const PHONE_GUIDANCE =
  "Android capsules (template android-14-desktop) carry a phone: drive it with capsulate_phone (screenshot, ui_tree or find, tap_element or tap, type in any script, back, home, recents), in the phone's own pixels (720x1280 unless info says otherwise).";

const phoneParams = z.object({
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
      name: z.string().optional().describe("text, description, hint or resource id"),
      text: z.string().optional().describe("match the name or the value"),
      exact: z.boolean().optional(),
      state: z.string().optional().describe("enabled, focused, checked, selected, scrollable"),
    })
    .optional(),
  elementAction: z.enum(ELEMENT_ACTIONS).optional(),
  value: z.string().optional().describe("element set_value: the text"),
  index: z.number().int().min(0).optional().describe("which match, when several do"),
  timeoutMs: z.number().int().min(0).max(60000).optional(),
  maxDepth: z.number().int().min(1).max(60).optional(),
  format: z.enum(["png", "jpeg"]).optional(),
  scale: z.number().min(0.1).max(1).optional(),
  preset: z.enum(SCREEN_PRESETS).optional().describe("screen_size: phone 720x1280, phone-large 1080x2400, tablet 1600x2560, tablet-landscape 2560x1600"),
  width: z.number().int().min(320).max(2560).optional().describe("screen_size: even pixels"),
  height: z.number().int().min(320).max(2560).optional().describe("screen_size: even pixels"),
  dpi: z.number().int().min(120).max(640).optional().describe("screen_size: density, default 320"),
  screenshot: z.boolean().optional().describe("return a screenshot of the phone after the action"),
  screenshotDelayMs: z.number().optional(),
});

export type PhoneArgs = z.infer<typeof phoneParams>;

/** The fields an action needs and did not get. */
export function phoneMissing(a: PhoneArgs): string[] {
  const need: Partial<Record<PhoneArgs["action"], Array<keyof PhoneArgs>>> = {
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
  const out = (need[a.action] ?? []).filter((k) => a[k] === undefined) as string[];
  if (a.action === "swipe" && !a.path) {
    for (const k of ["x", "y", "x2", "y2"] as const) if (a[k] === undefined) out.push(k);
  }
  if (a.action === "key" && a.keys && a.keys.length === 0) out.push("keys");
  if (a.action === "screen_size" && !a.preset && (a.width === undefined || a.height === undefined)) {
    out.push("preset (or width and height)");
  }
  return out;
}

export function phoneToolSpec(cap: Capsulate) {
  return {
    name: "capsulate_phone",
    description:
      "Act on the phone of an Android capsule, in the phone's own pixels. screenshot (format, scale) returns a base64 image; tap {x, y, count}; long_press {x, y}; swipe {x, y, x2, y2} or {path}, hold presses first (moves an icon); scroll {x, y, dy} (dy > 0 shows what is below); type {text} into the focused field, any script; key {keys: ['enter'] or ['ctrl+a']}; back, home, recents; ui_tree; find, wait (timeoutMs) and tap_element by selector {role, name, text, exact, state}, where name also matches a resource id such as 'com.android.settings:id/search'; element {selector, elementAction, value}; info gives the screen size and the app in front; screen_size {preset: phone, phone-large, tablet or tablet-landscape} or {width, height, dpi} changes the phone's screen size (a few seconds, then every coordinate is in the new size). On a capsule without a phone it fails and never touches the desktop.",
    parameters: phoneParams,
    execute: async (a: PhoneArgs): Promise<unknown> => {
      const gaps = phoneMissing(a);
      if (gaps.length) return { ok: false, error: "invalid", message: `the ${a.action} action needs ${gaps.join(", ")}` };
      const phone = cap.capsules.phone(a.sessionId);
      const shot = { screenshot: a.screenshot, screenshotDelayMs: a.screenshotDelayMs };
      switch (a.action) {
        case "screenshot": {
          const s = await phone.screenshot({ format: a.format, scale: a.scale });
          return { imageB64: s.imageB64, width: s.width, height: s.height, format: s.format, scale: s.scale };
        }
        case "tap":
          return phone.tap(a.x!, a.y!, { count: a.count, ...shot });
        case "long_press":
          return phone.longPress(a.x!, a.y!, shot);
        case "swipe":
          return a.path
            ? phone.stroke(a.path as Array<[number, number]>, { hold: a.hold, ...shot })
            : phone.swipe(a.x!, a.y!, a.x2!, a.y2!, { hold: a.hold, ...shot });
        case "scroll":
          return phone.scroll(a.x!, a.y!, a.dx ?? 0, a.dy ?? 0, shot);
        case "type":
          return phone.type(a.text!, shot);
        case "key":
          return phone.key(a.keys!, shot);
        case "back":
        case "home":
        case "recents":
          return phone.key([a.action], shot);
        case "ui_tree":
          return phone.uiTree({ maxDepth: a.maxDepth, interesting: true });
        case "find":
          return phone.findElement(a.selector!);
        case "wait":
          return phone.waitElement(a.selector!, { timeoutMs: a.timeoutMs });
        case "tap_element":
          return { tapped: await phone.tapElement(a.selector!, { waitMs: a.timeoutMs }) };
        case "element":
          return phone.elementAction(a.elementAction!, a.selector!, { value: a.value, index: a.index });
        case "info":
          return phone.screenInfo();
        case "screen_size":
          return phone.setScreen(a.preset ?? { width: a.width!, height: a.height!, dpi: a.dpi });
      }
    },
  };
}
