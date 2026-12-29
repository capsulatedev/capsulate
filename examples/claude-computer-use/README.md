# claude-computer-use

## What it does

Gives Claude a real Ubuntu desktop to use. The program launches a desktop capsule, hands it to
the Anthropic SDK's tool runner as the computer for Claude's computer use tool, and asks Claude
to write a haiku in the Text Editor and save it. You can watch every click from the console link
it prints. At the end it checks the file with one command inside the capsule, then destroys it.

Claude sees screenshots and drives the mouse and keyboard. Capsulate is the computer: an
isolated KVM virtual machine with nothing of yours on it, which is the setup Anthropic asks for
before you run computer use.

```ts
import Anthropic from "@anthropic-ai/sdk";
import { Capsulate } from "@capsulate/sdk";
import { CapsulateComputerToolset } from "@capsulate/ai-tools/claude";

const capsule = await new Capsulate().capsules.launch({ template: "ubuntu-22.04-desktop", size: "1c2g" });
const computer = new CapsulateComputerToolset(capsule, { confirm: () => true });

const final = await new Anthropic().beta.messages.toolRunner({
  model: "claude-opus-5-5",
  max_tokens: 16000,
  tools: [computer],
  messages: [{ role: "user", content: "Open the Text Editor and write a haiku." }],
});
```

## Run it

```bash
npm install
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
ant auth login                            # or: export ANTHROPIC_API_KEY="..."
npm start
```

Your own task: `npm start -- "Open Firefox and find the weather in Lisbon"`.
A person approves every keystroke first: `ASK=1 npm start`.

Expected output (shortened):

```
launched sess-ubuntu-22.04-desktop-0a1b2c3d
watch it live: https://app.capsulate.dev/live/sess-ubuntu-22.04-desktop-0a1b2c3d?t=...

screen 1280x800, task: Open the Text Editor from the applications menu, ...

  screenshot {}
  left_click {"coordinate":[24,770]}
claude: The applications grid is open. I will search for the Text Editor.
  type {"text":"text editor"}
  key {"text":"Return"}
  ...
claude: I wrote the haiku in the Text Editor and saved it as ~/haiku.txt.

verified, haiku.txt holds:
Lids closed, fans asleep
...
destroyed sess-ubuntu-22.04-desktop-0a1b2c3d
```

## How the adapter works

`CapsulateComputerToolset` is a driver for `computer_toolset_20260801`, the computer use tool of
Claude Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5.2 and Mythos 5.2 (and of Opus 5, Sonnet 5 and
Opus 4.8, which also take the older form). It subclasses the SDK's
`BetaAbstractComputerToolset20260801`, so the tool runner, the `confirm` check and the result
blocks are the SDK's own.

- **Coordinates.** Claude points in the pixels of the screenshots it gets. A screen larger than
  the model's image limit (2576 pixels on the long edge, 4784 visual tokens) is shrunk, and every
  point is mapped back to the display. A point outside the screenshot is refused, never moved.
  The 1280x800 desktop fits as it is.
- **What runs.** 13 of the tool's 17 actions: `screenshot`, `zoom`, `left_click`, `right_click`,
  `middle_click`, `double_click`, `left_click_drag`, `mouse_move`, `cursor_position`, `scroll`,
  `type`, `key` and `wait`. The capsule cannot yet do `triple_click`, `left_mouse_down`,
  `left_mouse_up` or `hold_key`, so the toolset declares them off and Claude never calls them.
  A modifier held during a click or a scroll (`"text": "shift"`) is refused with a sentence
  Claude can act on; chords through `key` work.
- **Key names.** Claude writes xdotool names (`Return`, `ctrl+s`, `alt+Tab`). Common spellings
  (`Enter`, `Esc`, `cmd+c`, `PageDown`) are mapped to them. Linux and Windows capsules take the
  same names.
- **A person at the screen.** If someone takes the screen in the live console, the capsule
  refuses AI input and Claude is told a person is driving. Pass `waitForHandbackMs` to wait for
  them to hand it back instead.

Options: `imageLimits` (a smaller `maxLongEdge` makes each turn cheaper), `format: "jpeg"`,
`maxWaitSeconds` (30), `maxScrollAmount` (30), `maxKeyRepeat` (100), `waitForHandbackMs` (0).

### Older models and Amazon Bedrock

Opus 4.7, Opus 4.6 and Sonnet 4.6 take only the earlier tool, `computer_20251124`, and so does
Amazon Bedrock. Use `CapsulateComputerTool20251124` in a loop you write:

```ts
import { CapsulateComputerTool20251124, COMPUTER_20251124_BETA } from "@capsulate/ai-tools/claude";

const tool = new CapsulateComputerTool20251124(capsule);
const tools = [await tool.definition()]; // display size = the screenshot size
// client.beta.messages.create({ betas: [COMPUTER_20251124_BETA], tools, ... }), then for each
// tool_use block of the "computer" tool: results.push(await tool.toolResult(block))
```

Its screenshots fit the older models' limits (1568 pixels, 1.15 megapixels) unless you pass
`imageLimits: CURRENT_IMAGE_LIMITS`.

## Safety

The SDK refuses to build a driver that types without a `confirm` callable. This example approves
every action and prints it, which fits a fresh capsule with no accounts signed in. Once a capsule
is signed in to something real, approve keyboard input yourself (`ASK=1` shows how), keep
terminals off the screen unless the task needs one, and treat everything on the screen as
untrusted: a page can try to steer what Claude types.

## Expected time

Two to four minutes. The launch comes from the warm pool in a few seconds; each action takes
about a third of a second on the capsule, and most of the time is Claude looking at
screenshots.

## Expected cost

Capsulate: one Micro `1c2g` capsule at 8 credits an hour, about 4 minutes:
`8 / 60 * 4 = 0.53` credits, about 0.005 USD. Clicks, keystrokes and screenshots are free. Micro
is the largest size a Free account runs; larger sizes open with a first purchase.

Claude: billed by Anthropic on your key. The computer toolset adds about 4,500 input tokens to
each request, and a 1280x800 screenshot is about 1,300 more (`ceil(1280 / 28) * ceil(800 / 28)`).

## Files

- `index.ts`: the program.
- The adapter: [`packages/ai-tools/src/claude`](../../packages/ai-tools/src/claude).
