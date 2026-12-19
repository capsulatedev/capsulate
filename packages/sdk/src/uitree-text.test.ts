// formatUITree: the outline an agent reads instead of the pretty-printed JSON tree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatUITree } from "./index.js";
import type { UINode, UITreeResult } from "./index.js";

const el = (role: string, name: string, x: number, y: number, w: number, h: number, states: string[], extra: Partial<UINode> = {}): UINode => ({
  role, name, value: "", x, y, w, h, cx: x + Math.floor(w / 2), cy: y + Math.floor(h / 2), states, ...extra,
});

const tree: UITreeResult = {
  backend: "atspi",
  scope: "screen",
  offscreen: 3314,
  nodeCount: 5,
  roots: [
    el("window", "Docs - Google Chrome", 0, 0, 1280, 760, ["enabled", "visible"], {
      children: [
        el("text", "Search docs", 600, 200, 284, 24, ["enabled", "visible", "focusable", "focused"], { value: "capsules" }),
        el("button", "Submit", 900, 200, 80, 24, ["visible"]),
        el("link", "Pricing", 40, 12, 60, 16, ["enabled", "visible"], { value: "Pricing" }),
        el("checkbox", "Remember me", 600, 240, 120, 20, ["enabled", "visible", "checked"]),
      ],
    }),
  ],
};

test("one line an element: role, name, value, the point to click, the states that matter", () => {
  const text = formatUITree(tree);
  const lines = text.split("\n");
  assert.match(lines[0] ?? "", /^UI tree \(atspi, scope screen\): 5 elements on the screen; 3314 more off the screen \(scroll, or ask for scope "all"\)\./);
  assert.deepEqual(lines.slice(1), [
    'window "Docs - Google Chrome" [0,0 1280x760]',
    '  text "Search docs" = "capsules" @742,212 focused',
    '  button "Submit" @940,212 disabled',
    '  link "Pricing" @70,20',
    '  checkbox "Remember me" @660,250 checked',
  ]);
});

test("a long answer stops at maxChars and says how many elements it left out", () => {
  const many: UITreeResult = {
    backend: "uia",
    scope: "all",
    nodeCount: 500,
    roots: [el("window", "List", 0, 0, 800, 600, ["enabled"], {
      children: Array.from({ length: 499 }, (_, i) => el("list item", `Row ${i}`, 0, i * 20, 800, 20, ["enabled"])),
    })],
  };
  const text = formatUITree(many, { maxChars: 2000 });
  assert.ok(text.length < 2400, `${text.length}`);
  const last = text.split("\n").at(-1) ?? "";
  assert.match(last, /^… \d+ more elements not shown\. Narrow with window, or find what you need with find_element\.$/);
  const shown = text.split("\n").filter((l) => l.includes('"Row ')).length;
  assert.equal(Number(last.match(/\d+/)?.[0]), 500 - 1 - shown);
});

test("long names and values are cut, line breaks folded", () => {
  const t: UITreeResult = { backend: "atspi", roots: [el("text", "Notes", 0, 0, 10, 10, ["enabled"], { value: "a\n".repeat(400) })] };
  const line = formatUITree(t, { maxText: 20 }).split("\n")[1];
  assert.equal(line, 'text "Notes" = "a a a a a a a a a a…" [0,0 10x10]');
});

test("no accessibility layer: say so and point to a screenshot", () => {
  assert.equal(
    formatUITree({ backend: "none", roots: [], _note: "atspi unavailable" }),
    "No UI tree: the capsule has no accessibility layer (atspi unavailable). Use a screenshot.",
  );
});
