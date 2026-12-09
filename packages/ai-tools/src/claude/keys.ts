// Key names for Claude's `key` member. Claude writes xdotool key syntax ("Return", "ctrl+s", "alt+Tab"), and
// sometimes a common spelling of the same key ("Enter", "Esc", "cmd+c", "PageDown"). The capsule's key route takes
// xdotool names on Linux and maps the same names on Windows, and it accepts only [A-Za-z0-9_+-] in a token. This
// module turns what Claude sends into those tokens, or says why it cannot.

/** One spelling, lower-cased, to the xdotool name the capsule understands. */
const NAMED: Record<string, string> = {
  enter: "Return",
  return: "Return",
  esc: "Escape",
  escape: "Escape",
  tab: "Tab",
  space: "space",
  spacebar: "space",
  backspace: "BackSpace",
  del: "Delete",
  delete: "Delete",
  ins: "Insert",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "Page_Up",
  page_up: "Page_Up",
  pgup: "Page_Up",
  prior: "Page_Up",
  pagedown: "Page_Down",
  page_down: "Page_Down",
  pgdn: "Page_Down",
  next: "Page_Down",
  up: "Up",
  arrowup: "Up",
  down: "Down",
  arrowdown: "Down",
  left: "Left",
  arrowleft: "Left",
  right: "Right",
  arrowright: "Right",
  menu: "Menu",
  print: "Print",
  printscreen: "Print",
  capslock: "Caps_Lock",
  caps_lock: "Caps_Lock",
};

/** Modifiers, lower-cased, to the names the capsule's chords use. */
const MODIFIERS: Record<string, string> = {
  ctrl: "ctrl",
  control: "ctrl",
  ctl: "ctrl",
  alt: "alt",
  option: "alt",
  opt: "alt",
  shift: "shift",
  super: "super",
  win: "super",
  windows: "super",
  meta: "super",
  cmd: "super",
  command: "super",
};

/** Punctuation keys Claude may write as the character, to their xdotool names. */
const SYMBOLS: Record<string, string> = {
  "+": "plus",
  "-": "minus",
  "=": "equal",
  "/": "slash",
  "\\": "backslash",
  ".": "period",
  ",": "comma",
  ";": "semicolon",
  "'": "apostrophe",
  "`": "grave",
  "[": "bracketleft",
  "]": "bracketright",
};

const TOKEN = /^[A-Za-z0-9_+-]+$/;

/** Thrown for a key the capsule cannot press. The message is written for the model to read. */
export class KeyNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeyNameError";
  }
}

/** A table lookup that never reaches Object.prototype ("constructor" is not a key). */
function own(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function keyName(raw: string): string {
  const lower = raw.toLowerCase();
  const known = own(NAMED, lower) ?? own(MODIFIERS, lower) ?? own(SYMBOLS, raw);
  if (known) return known;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) return lower.toUpperCase();
  if (raw.length > 0 && TOKEN.test(raw) && !raw.includes("+")) return raw;
  throw new KeyNameError(
    `"${raw}" is not a key name the capsule knows. Use xdotool names such as Return, Escape, Tab, BackSpace, ` +
      `Page_Down, F5, a single letter or digit, or a chord such as ctrl+s.`,
  );
}

/**
 * One chord ("ctrl+shift+t", "Enter", "cmd+c") to the capsule's token ("ctrl+shift+t", "Return", "super+c").
 * A "+" key is written "plus" or as the last character of the chord ("ctrl++").
 */
export function normalizeChord(chord: string): string {
  const text = chord.trim();
  if (text === "") throw new KeyNameError("The key text is empty. Send a key name such as Return, or a chord such as ctrl+s.");
  let parts: string[];
  if (text === "+") parts = ["+"];
  else if (text.endsWith("++")) parts = [...text.slice(0, -2).split("+"), "+"];
  else parts = text.split("+");
  if (parts.some((p) => p === "")) throw new KeyNameError(`"${chord}" is not a valid chord. Join keys with "+", as in ctrl+s.`);
  const keys = parts.map(keyName);
  const token = keys.join("+");
  if (!TOKEN.test(token)) throw new KeyNameError(`"${chord}" cannot be sent to the capsule.`);
  return token;
}

/**
 * The `text` of a `key` call to the capsule's tokens. Several chords separated by spaces ("Down Down Return") are
 * pressed in order, as xdotool does with the same text.
 */
export function normalizeKeyText(text: string): string[] {
  const chords = text.trim().split(/\s+/).filter((c) => c !== "");
  if (chords.length === 0) return [normalizeChord("")];
  return chords.map(normalizeChord);
}

/**
 * Modifiers that Claude asks to hold during a click or scroll (`text` on those members: "shift", "ctrl+shift").
 * Returns the normalized names, or an empty list when there are none.
 */
export function normalizeModifiers(text: string | null | undefined): string[] {
  if (text == null || text.trim() === "") return [];
  return text
    .trim()
    .split("+")
    .map((m) => {
      const name = own(MODIFIERS, m.trim().toLowerCase());
      if (!name) throw new KeyNameError(`"${m}" is not a modifier. Hold shift, ctrl, alt or super.`);
      return name;
    });
}
