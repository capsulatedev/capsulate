// OpenAI computer use on a real Ubuntu desktop. The Responses API's computer tool looks at screenshots and asks
// for clicks, typing and keys; this program carries them out on a Capsulate desktop capsule, sends back the next
// screenshot, and repeats until the model is done. You watch it live from the link it prints.
//
//   npm install
//   export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
//   export OPENAI_API_KEY="sk-..."
//   npm start                                  # or: npm start -- "your own task"
import OpenAI from "openai";
import type { ComputerAction, ResponseComputerToolCall, ResponseInputItem } from "openai/resources/responses/responses";
import { Capsulate, type Capsule } from "@capsulate/sdk";
import { createInterface } from "node:readline/promises";

// Any OpenAI model that takes the `computer` tool. Set OPENAI_MODEL to use another.
const MODEL = process.env.OPENAI_MODEL ?? "gpt-5.4";
const MAX_TURNS = Number(process.env.MAX_TURNS ?? 40);
const TASK =
  process.argv.slice(2).join(" ") ||
  "Open the Text Editor from the applications menu, write a haiku about a computer that wakes in under a second, " +
    "and save it in the home folder as haiku.txt.";

// The computer tool names keys as "CTRL", "ENTER", "ARROWLEFT"; the capsule takes xdotool names ("ctrl", "Return",
// "Left") joined by "+". Declared here, above the program: the program runs at the top level with await, so a const
// declared below it is not initialized yet when keyName first reads it.
const KEYS: Record<string, string> = {
  ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", shift: "shift", cmd: "super", meta: "super", super: "super",
  win: "super", enter: "Return", return: "Return", esc: "Escape", escape: "Escape", tab: "Tab", space: "space",
  backspace: "BackSpace", delete: "Delete", del: "Delete", insert: "Insert", home: "Home", end: "End",
  pageup: "Page_Up", pagedown: "Page_Down", up: "Up", down: "Down", left: "Left", right: "Right",
  arrowup: "Up", arrowdown: "Down", arrowleft: "Left", arrowright: "Right", capslock: "Caps_Lock",
  "-": "minus", "=": "equal", "/": "slash", ".": "period", ",": "comma", ";": "semicolon", "+": "plus",
};

if (!process.env.CAPSULATE_API_KEY || !process.env.OPENAI_API_KEY) {
  console.error("Set CAPSULATE_API_KEY and OPENAI_API_KEY first.");
  process.exit(1);
}

const openai = new OpenAI();
const cap = new Capsulate();
const box = await cap.capsules.launch({ template: "ubuntu-desktop", size: "1c2g", record: true });
console.log(`launched ${box.id}`);

try {
  await box.setPace("natural");
  console.log(`watch it live: ${(await box.consoleLink({ mode: "view" })).url}\n`);

  let scale = 1; // the last screenshot's scale: the model's coordinates are in that image
  const shoot = async (): Promise<string> => {
    const shot = await box.screenshot();
    scale = shot.scale ?? 1;
    return `data:image/png;base64,${shot.imageB64}`;
  };

  let response = await openai.responses.create({
    model: MODEL,
    tools: [{ type: "computer" }],
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: `${TASK}\nThe computer is an Ubuntu 22.04 desktop (XFCE). Here is the screen.` },
          { type: "input_image", image_url: await shoot(), detail: "auto" },
        ],
      },
    ],
    truncation: "auto",
  });

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    for (const item of response.output) {
      if (item.type === "message") for (const c of item.content) if (c.type === "output_text") console.log(`model: ${c.text}`);
    }
    const calls = response.output.filter((o): o is ResponseComputerToolCall => o.type === "computer_call");
    if (calls.length === 0) break;

    const outputs: ResponseInputItem[] = [];
    for (const call of calls) {
      // OpenAI flags some steps (a suspicious page, an unexpected domain) for a person to confirm first. The field
      // is left out of a call that has none, whatever the type says.
      const pending = call.pending_safety_checks ?? [];
      if (pending.length > 0 && !(await confirm(pending.map((c) => c.message ?? c.code ?? c.id)))) {
        throw new Error("stopped at a safety check");
      }
      for (const action of call.actions ?? (call.action ? [call.action] : [])) {
        console.log(`  ${action.type} ${JSON.stringify(withoutType(action))}`);
        await perform(box, action, (v) => Math.round(v / scale));
      }
      outputs.push({
        type: "computer_call_output",
        call_id: call.call_id,
        ...(pending.length > 0 ? { acknowledged_safety_checks: pending } : {}),
        output: { type: "computer_screenshot", image_url: await shoot() },
      });
    }
    response = await openai.responses.create({
      model: MODEL,
      tools: [{ type: "computer" }],
      previous_response_id: response.id,
      input: outputs,
      truncation: "auto",
    });
  }

  // Check the result from inside the machine, not from the model's word.
  const check = await box.exec(["bash", "-lc", "cat ~/haiku.txt 2>/dev/null || ls -la ~"]);
  console.log(`\nfrom inside the capsule:\n${check.stdout}`);
} finally {
  await box.destroy();
  console.log(`destroyed ${box.id}; its recording is on the run's result page in the dashboard`);
}

// perform carries out one action of the computer tool on the capsule. `at` turns the model's image coordinates
// into the screen's.
async function perform(c: Capsule, a: ComputerAction, at: (v: number) => number): Promise<void> {
  const hold = "keys" in a && a.keys && a.keys.length > 0 ? a.keys : null;
  if (hold && a.type !== "keypress") {
    // A click or scroll with keys held (shift-click): the capsule takes the chord around a click only through
    // runActions; this example keeps to plain actions and says so.
    console.log(`    (held keys ${hold.join("+")} ignored)`);
  }
  switch (a.type) {
    case "click":
      if (a.button === "back" || a.button === "forward") return void (await c.key([a.button === "back" ? "alt+Left" : "alt+Right"]));
      return void (await c.click(at(a.x), at(a.y), { button: a.button === "wheel" ? "middle" : a.button }));
    case "double_click":
      return void (await c.click(at(a.x), at(a.y), { count: 2 }));
    case "move":
      return void (await c.move(at(a.x), at(a.y)));
    case "drag":
      return void (await c.stroke(a.path.map((p) => [at(p.x), at(p.y)] as [number, number])));
    case "scroll":
      return void (await c.scroll(at(a.x), at(a.y), Math.sign(a.scroll_x) * Math.ceil(Math.abs(a.scroll_x) / 100), Math.sign(a.scroll_y) * Math.ceil(Math.abs(a.scroll_y) / 100)));
    case "type":
      return void (await c.type(a.text));
    case "keypress":
      return void (await c.key([a.keys.map(keyName).join("+")]));
    case "wait":
      return void (await new Promise((r) => setTimeout(r, 2000)));
    case "screenshot":
      return; // the next screenshot goes back after every call anyway
  }
}

function keyName(raw: string): string {
  const k = raw.trim();
  const lower = k.toLowerCase();
  if (Object.hasOwn(KEYS, lower)) return KEYS[lower];
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) return lower.toUpperCase();
  if (/^[a-z0-9]$/i.test(k)) return lower;
  throw new Error(`no capsule key for "${raw}"`);
}

function withoutType(a: ComputerAction): Record<string, unknown> {
  const { type: _type, ...rest } = a;
  return rest;
}

async function confirm(messages: string[]): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`OpenAI asks a person to confirm:\n  ${messages.join("\n  ")}\nGo on? [y/N] `);
  rl.close();
  return answer.trim().toLowerCase() === "y";
}
