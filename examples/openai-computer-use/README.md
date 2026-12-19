# openai-computer-use

## What it does

Gives an OpenAI model a real Ubuntu desktop to use. The program launches a desktop capsule and
runs the loop of the Responses API's `computer` tool: the model looks at a screenshot and asks for
clicks, typing and keys, the program carries them out on the capsule, sends back the next
screenshot, and repeats until the model stops asking. You can watch every step from the link it
prints. At the end it checks the result with one command inside the capsule, then destroys it.

The model sees and decides; Capsulate is the computer: an isolated KVM virtual machine with
nothing of yours on it, which is the setup OpenAI recommends for computer use.

```ts
const box = await new Capsulate().capsules.launch({ template: "ubuntu-desktop", size: "1c2g", record: true });

let response = await openai.responses.create({
  model: "gpt-5.4",
  tools: [{ type: "computer" }],
  input: [{ role: "user", content: [{ type: "input_text", text: task }, { type: "input_image", image_url: screenshot }] }],
});
// for each computer_call: run its actions on the capsule, answer with a computer_call_output screenshot
```

## Run it

```bash
npm install
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
export OPENAI_API_KEY="sk-..."
npm start
```

Your own task: `npm start -- "Open Firefox and find the weather in Lisbon"`.
Another model: `OPENAI_MODEL=... npm start`. The default is `gpt-5.4`; any model that takes the
`computer` tool works. `MAX_TURNS` (40) caps the loop.

Expected output (shortened):

```
launched sess-ubuntu-22.04-desktop-0a1b2c3d
watch it live: https://app.capsulate.dev/live/sess-ubuntu-22.04-desktop-0a1b2c3d?t=...

  click {"button":"left","x":24,"y":770}
  type {"text":"text editor"}
  keypress {"keys":["ENTER"]}
  ...
model: I wrote the haiku in the Text Editor and saved it as ~/haiku.txt.

from inside the capsule:
Lids closed, fans asleep
...
destroyed sess-ubuntu-22.04-desktop-0a1b2c3d; its recording is on the run's result page in the dashboard
```

## How the actions map

| Computer tool action | Capsule call |
| --- | --- |
| `click` (left, right, wheel) | `click(x, y, { button })`; `back` and `forward` become `alt+Left` and `alt+Right` |
| `double_click` | `click(x, y, { count: 2 })` |
| `move` | `move(x, y)` |
| `drag` | `stroke(path)` |
| `scroll` | `scroll(x, y, dx, dy)`, one notch per 100 pixels the model asks for |
| `type` | `type(text)` |
| `keypress` | `key(["ctrl+s"])`, after mapping OpenAI's names (`CTRL`, `ENTER`, `ARROWLEFT`) to the capsule's |
| `wait` | two seconds |
| `screenshot` | nothing: a fresh screenshot goes back after every call |

Coordinates are in the pixels of the screenshot the model saw. If the capsule ever sends a scaled
screenshot, the program maps points back with its `scale`. Keys held during a click (shift-click)
are printed and left out; use `runActions` if your task needs them.

## Safety

OpenAI marks some steps with `pending_safety_checks` (a suspicious page, an unexpected domain).
The program stops and asks you at the terminal before it goes on. The capsule starts empty and
signed in to nothing; once it holds anything real, watch it from the link and treat everything on
the screen as untrusted, because a page can try to steer what the model types.

## Expected time

About 40 seconds for the default task, measured on a live run (2026-12-18) with `gpt-5.4`. The
launch comes from the warm pool in a few seconds; most of the time is the model looking at
screenshots. A task with more steps takes longer, a few seconds a step.

## Expected cost

Capsulate: one Micro `1c2g` capsule at 8 credits an hour, metered per second; on the live run it
was alive 35 seconds: about 0.078 credits, under 0.001 USD. Clicks, keystrokes and screenshots are
free.

OpenAI: billed by OpenAI on your key, mostly for the screenshots the model reads each turn.

## Files

- `src/index.ts`: the program, with the action and key mapping at the bottom.
