# desktop-handoff-rollback

## What it does

The script behind the recording on capsulate.dev. An agent works on a Linux desktop while you
watch it through a console link:

1. it opens the terminal and the text editor by their names (no coordinates), writes a short
   system report, saves it through the Save As dialog, and checks it twice: the editor's title on
   the screen and the file on disk;
2. it saves a checkpoint of the whole machine;
3. it "tidies up" and empties the report by mistake. Its check fails;
4. it hands the screen to you by the same link, with a note, and waits. You look, and press
   "Done, hand back" (you can add a note);
5. it restores the checkpoint and opens the report again: it is back, on the screen and on disk;
6. it deletes the checkpoint and destroys the capsule, also when a step fails.

All of it is in `src/story.ts`, one function. `src/index.ts` runs it with you watching.

## Run it

```bash
npm install
export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
npm start
```

The program prints a console link and waits 20 seconds. Open it in your browser: you see the
desktop, the agent's actions drawn over it and its narration in the bar at the top. When the
agent hands you the screen, the bar shows its note and a "Done, hand back" button. If nobody
hands back within 5 minutes, the program ends the handoff with your key and carries on.

The link is a credential for that capsule until the capsule ends. Open it yourself; do not paste
it into a chat or an issue.

Expected output, roughly:

```
[  1.9 s] launched sess-ubuntu-22.04-desktop-0a1b2c3d in 1870 ms

Open the live screen now (a control link):

  https://app.capsulate.dev/live/sess-ubuntu-22.04-desktop-0a1b2c3d?t=...

[  2.4 s] waiting 20 s for you to open it...
[ 41.0 s] saved and checked (the window title shows report.txt)
[ 43.1 s] checkpoint: {"name":"known-good","bytes":...,"ms":...}
[ 43.1 s] checkpoint snap_... in ... ms
[ 60.3 s] handed back: "Restore the checkpoint, please."
[ 60.3 s] restoring: {}
[ ...   ] restored into sess-ubuntu-22.04-desktop-7f8e9d0c in ... ms
[ ...   ] restore: {"ms":...}
[ ...   ] the report is back (on the screen: yes)
[ ...   ] destroyed sess-ubuntu-22.04-desktop-7f8e9d0c

verified: the report came back with the checkpoint.
```

## The calls to understand

```ts
// Watch it, and take over: a control link opens the live console in any browser, no login.
await box.setPace("natural");   // human speed while a person watches
const link = await box.consoleLink({ mode: "control" });

// Find and act by name, then check, on the screen and on disk.
await box.findAndClick({ role: "button", name: "Application Finder" });
await box.waitFor("window", { window: "report.txt" });
const text = await box.readFileText("/home/capsulate/Desktop/report.txt");

// Ask a person, and wait until they hand the screen back.
const back = await box.handoff("I emptied the report by mistake.");

// Restore: a NEW capsule cloned from the checkpoint; the damaged one is destroyed.
box = await box.rollback(checkpoint.id);
await box.waitUntilActive();
```

Restoring does not rewind the running machine: it starts a fresh capsule from the checkpoint's
disk, so the desktop starts again, the files are back and the capsule id changes. That is why
the story asks for a second console link after the restore.

## Expected time

About 2 minutes on Linux. The capsule comes from the warm pool in about 2 seconds; the program
waits 20 seconds for you to open the link (twice: after the launch and after the restore); the
agent's steps take about 20 seconds at the natural pace; the handoff takes as long as you look;
the restore boots a fresh desktop from the checkpoint, which takes longer than a warm launch.

## Expected cost

Two capsules, because the restore creates the second one. Size `1c2g` (Micro, a size every plan
runs, the free one included) is 8 credits an hour. Budget 2 minutes for the first and 2 for the
restored one:

```
8 credits/hour x 2 minutes (first)      = about 0.27 credits
8 credits/hour x 2 minutes (restored)   = about 0.27 credits
                                 total  = about 0.53 credits = about 0.005 USD
```

The checkpoint is storage while it is held, and the program deletes it at the end. Clicks,
typing, screenshots, the link and the narration are free.

A free team runs one capsule at a time. The restore starts the second capsule before the first
is destroyed, so the API lets a restore of the capsule you are running go one over the limit and
destroys the old capsule once the restored one is up: a free team never holds two.

## What to change first

- Replace the scripted mistake with the real risky step: an installer, a settings dialog, a
  migration. Keep the checkpoint before it and the check after it.
- `box.handoff(note, { wait: false })` returns at once; poll `box.control()` while the agent
  does something else.
- Use `mode: "view"` for a link that can only watch.
