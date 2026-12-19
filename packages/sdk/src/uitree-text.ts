// formatUITree: a UI tree as a short outline for a model to read, one element a line.
//
// The JSON tree spells out x, y, w, h, cx, cy, value and every state of every element. Pretty printed (as an MCP
// answer is) a busy Chrome page came to 1.56 MB, about 490,000 tokens, and a plain text editor with the panel to
// 131 KB: the model read for a long time, or the answer passed the client's limit and the agent fell back to
// screenshots. The outline keeps what an agent acts on: role, name, value when it says more than the name, the point
// to click, and the states that change what to do (focused, checked, disabled, occluded, ...). The same Chrome page
// (on-screen scope) is about 10 KB and the text editor about 1 KB.

import type { FindElementResult, UIElement, UINode, UITreeResult } from "./types.js";

export interface FormatUITreeOptions {
  /** Stop after this many characters (default 60,000, about 15,000 tokens) and say how many elements were cut. */
  maxChars?: number;
  /** The longest name or value shown (default 160 characters). */
  maxText?: number;
}

// States worth a word: the rest (enabled, visible, focusable) hold for nearly every element and say nothing.
const SHOWN_STATES = ["focused", "checked", "selected", "expanded", "occluded", "offscreen"];
// Roles a person acts on: for these a missing "enabled" is worth saying.
const ACTIONABLE = new Set([
  "button", "checkbox", "radio", "link", "text", "combobox", "menu item", "tab", "slider", "spinbutton", "list item",
  "menu", "edit", "hyperlink",
]);

function clip(s: string, max: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

function line(n: UIElement, depth: number, maxText: number, box = false): string {
  const parts = ["  ".repeat(depth) + (n.role || "element")];
  const name = n.name ? clip(n.name, maxText) : "";
  if (name) parts.push(JSON.stringify(name));
  const value = n.value ? clip(n.value, maxText) : "";
  if (value && value !== name) parts.push(`= ${JSON.stringify(value)}`);
  if (n.w > 0 && n.h > 0) {
    if (box) parts.push(`@${n.cx},${n.cy} [${n.x},${n.y} ${n.w}x${n.h}]`);
    else if (depth === 0) parts.push(`[${n.x},${n.y} ${n.w}x${n.h}]`);
    else parts.push(`@${n.cx},${n.cy}`);
  }
  const states = n.states ?? [];
  const words = SHOWN_STATES.filter((s) => states.includes(s));
  if (ACTIONABLE.has(n.role) && states.length > 0 && !states.includes("enabled")) words.unshift("disabled");
  if (words.length) parts.push(words.join(" "));
  return parts.join(" ");
}

/**
 * The tree as an indented outline: `role "name" = "value" @cx,cy states`, windows with their box. Coordinates are the
 * screen's pixels, the points click takes. The first line says what the tree covers and how much it left out.
 */
export function formatUITree(tree: UITreeResult, opts: FormatUITreeOptions = {}): string {
  if (tree.backend === "none") {
    const note = typeof tree._note === "string" ? ` (${tree._note})` : "";
    return `No UI tree: the capsule has no accessibility layer${note}. Use a screenshot.`;
  }
  const maxChars = opts.maxChars ?? 60_000;
  const maxText = opts.maxText ?? 160;
  const out: string[] = [];
  let size = 0;
  let shown = 0;
  let total = 0;
  let full = false;
  const walk = (nodes: UINode[] | undefined, depth: number) => {
    for (const n of nodes ?? []) {
      total++;
      if (!full) {
        const l = line(n, depth, maxText);
        if (size + l.length + 1 > maxChars) {
          full = true;
        } else {
          out.push(l);
          size += l.length + 1;
          shown++;
        }
      }
      walk(n.children, depth + 1);
    }
  };
  walk(tree.roots, 0);
  const notes: string[] = [];
  if (tree.scope === "screen") {
    notes.push(`${total} elements on the screen`);
    if (tree.offscreen) notes.push(`${tree.offscreen} more off the screen (scroll, or ask for scope "all")`);
  } else {
    notes.push(`${total} elements`);
  }
  if (tree.truncated) notes.push("the capsule cut the tree at its depth or size limit");
  const head = `UI tree (${tree.backend}${tree.scope ? `, scope ${tree.scope}` : ""}): ${notes.join("; ")}. ` +
    "Each line: role \"name\" = \"value\" @x,y (the point to click) and states.";
  const tail = full
    ? [`… ${total - shown} more elements not shown. Narrow with window, or find what you need with find_element.`]
    : [];
  return [head, ...out, ...tail].join("\n");
}

/** One element as a line: `role "name" = "value" @cx,cy [x,y wxh] states`. */
export function formatUIElement(e: UIElement, opts: FormatUITreeOptions = {}): string {
  return line(e, 0, opts.maxText ?? 160, true);
}

/** find_element's matches, best first, one a line, with a word on the ones a click would miss. */
export function formatMatches(r: FindElementResult, opts: FormatUITreeOptions = {}): string {
  if (r.backend === "none") {
    const note = typeof r._note === "string" ? ` (${r._note})` : "";
    return `No UI tree: the capsule has no accessibility layer${note}. Use a screenshot.`;
  }
  const matches = r.matches ?? [];
  if (!matches.length) return "No match. Check the selector against capsulate_ui_tree, or wait for the element.";
  const lines = matches.map((m, i) => `${i + 1}. ${formatUIElement(m, opts)}`);
  const head = `${r.count ?? matches.length} match(es), best first (on the screen and focused first). Each line: role "name" = "value" @x,y (the point to click) [box] and states.`;
  const notes: string[] = [];
  if (matches.some((m) => m.states?.includes("offscreen"))) {
    notes.push("An offscreen match is outside its window: scroll it into view (capsulate_element scroll_into_view) before you click.");
  }
  if (matches.some((m) => m.states?.includes("occluded"))) {
    notes.push("An occluded match is under another window: bring its window to the front first.");
  }
  return [head, ...lines, ...notes].join("\n");
}
