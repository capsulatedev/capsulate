// The script behind the recording on capsulate.dev (FEAT-73).
//
// An agent writes a short system report on a Linux desktop and checks that it is saved. It saves a
// checkpoint, then empties the report by mistake. Its check fails, so it hands the screen to a person by
// link and waits. When the person hands it back, it restores the checkpoint and checks that the report is
// back. Every call is the public SDK.
//
// index.ts runs it with you watching in your browser; tools/landing-hero in the Capsulate repository runs
// the same function to film the landing page's recording.
//
// A checkpoint is a snapshot of the capsule's disk. Restoring it launches a fresh capsule cloned from the
// snapshot and destroys the damaged one: the files come back, the desktop starts again, and the capsule id
// changes. That is why the story asks for a second console link after the restore.

import type { Capsule, Capsulate } from "@capsulate/sdk";

/** Moments worth a still picture. */
export type Moment = "verify" | "restored";

export interface Hooks {
  /** A console link for the capsule now on screen (a credential). Resolve once someone is watching it. */
  onLink(url: string, capsuleId: string): Promise<void>;
  /** One line per step. */
  log?(line: string): void;
  /** A moment worth a still picture; resolve once it is taken. */
  moment?(name: Moment): Promise<void>;
  /** A real answer from the API (what the checkpoint and the restore returned, and how long they took). */
  answer?(name: string, value: Record<string, unknown>): void;
}

export interface StoryOptions {
  /** How long to wait for the person to hand the screen back. Default 5 minutes. */
  handoffWaitMs?: number;
}

// The desktop's user is capsulate: /root/Desktop does not exist, and its Save dialog refuses the path.
export const REPORT = "/home/capsulate/Desktop/report.txt";
const MARK = "System report";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runStory(cap: Capsulate, hooks: Hooks, opts: StoryOptions = {}): Promise<void> {
  const log = hooks.log ?? (() => undefined);
  const t0 = Date.now();
  let box = await cap.capsules.launch({
    template: "ubuntu-desktop",
    size: "2c4g",
  });
  const firstId = box.id;
  log(`launched ${box.id} in ${Date.now() - t0} ms`);
  let checkpointId: string | undefined;
  try {
    await show(box, hooks);

    // 1. Find the terminal by its name, not by pixels, and gather a few facts.
    await box.say("I will write a system report and save it.");
    const terminal = await box.findAndClick({
      role: "button",
      name: "Terminal Emulator",
    });
    await offTheButton(box, terminal);
    await box.waitElement({ role: "terminal" }, { timeoutMs: 10_000 });
    await sleep(600);
    await box.type("uname -sr; nproc; free -h | head -2\n");
    await sleep(1500);
    const facts = await box.exec(["/bin/sh", "-c", FACTS]);
    const report = reportText(facts.stdout);

    // 2. Open the editor the same way, paste the report, save it through the Save As dialog.
    await box.say("Opening the text editor.");
    await openEditor(box);
    await box.clipboardSet(report);
    await box.key(["ctrl+v"]);
    await sleep(800);
    await box.key(["ctrl+s"]);
    await waitForDialog(box);
    await box.key(["ctrl+a"]);
    await box.type(REPORT);
    await sleep(300);
    await box.key(["Return"]);

    // 3. Check the result twice: the editor's title on the screen, the file on disk.
    const titled = await box.waitFor("window", { window: "report.txt", timeoutMs: 10_000 });
    const saved = await box.readFileText(REPORT);
    if (!saved.includes(MARK)) throw new Error("the report was not saved");
    log(`saved and checked (the window title ${titled.met ? "shows" : "does not show"} report.txt)`);
    await box.say("Checked: the report is saved.");
    await hooks.moment?.("verify");

    // 4. Save the whole machine before anything risky.
    await box.say("Saving a checkpoint of the whole machine.");
    const t1 = Date.now();
    const cp = await box.checkpoint("known-good");
    checkpointId = cp.id;
    hooks.answer?.("checkpoint", { name: cp.name, bytes: cp.bytes, ms: Date.now() - t1 });
    log(`checkpoint ${cp.id} in ${Date.now() - t1} ms`);

    // 5. The mistake: "tidying up" empties the report and saves it.
    await box.say("Tidying up the report.");
    await box.key(["ctrl+a"]);
    await box.key(["Delete"]);
    await sleep(600);
    await box.key(["ctrl+s"]);
    await sleep(1500);
    if ((await box.readFileText(REPORT)).includes(MARK)) throw new Error("the scripted mistake did not happen");

    // 6. The check fails, so the agent asks a person by link, and waits.
    await box.say("Check failed: the report is empty.");
    const back = await box.handoff(
      "I emptied the report by mistake.",
      { timeoutMs: opts.handoffWaitMs ?? 300_000 },
    );
    if (!back.handedBack) {
      // The AI may never release a person's hold; the owner's key may, which an unattended run needs.
      await box.releaseControl({ as: "person", note: "Nobody handed back in time." });
    }
    log(back.handedBack ? `handed back${back.note ? `: "${back.note}"` : ""}` : "no hand back in time");

    // 7. Restore: a fresh capsule cloned from the checkpoint. The damaged one is destroyed.
    await box.say("Restoring the checkpoint.");
    hooks.answer?.("restoring", {});
    const t2 = Date.now();
    box = await box.rollback(cp.id);
    await box.waitUntilActive();
    log(`restored into ${box.id} in ${Date.now() - t2} ms`);
    await show(box, hooks);
    await desktopReady(box);
    hooks.answer?.("restore", { ms: Date.now() - t2 });

    // 8. Open the report again and check that it is back, on the screen and on disk.
    await box.say("Back at the checkpoint. Opening the report.");
    await openReport(box);
    const shown = await box.waitFor("text", {
      selector: { role: "text" },
      text: MARK,
      timeoutMs: 15_000,
    });
    if (!(await box.readFileText(REPORT)).includes(MARK)) throw new Error("the restore did not bring the report back");
    log(`the report is back (on the screen: ${shown.met ? "yes" : "not seen"})`);
    await box.say("Verified: the report is back.");
    await hooks.moment?.("restored");
    await sleep(3000);
  } finally {
    // Reclaim the checkpoint's stored bytes (addressed by the capsule that took it), then the machine.
    if (checkpointId) await box.snapshots.delete(firstId, checkpointId).catch(() => undefined);
    try {
      await box.destroy();
      log(`destroyed ${box.id}`);
    } catch {
      log(`could not destroy ${box.id}: check the dashboard`);
    }
  }
}

// The same facts the agent typed into the terminal, captured reliably for the report.
const FACTS = "uname -sr; nproc; free -h | awk 'NR==2{print $2\" RAM\"}'; df -h / | awk 'NR==2{print $2\" disk\"}'";

export function reportText(stdout: string): string {
  const [kernel, cpus, mem, disk] = stdout.trim().split("\n");
  return [
    MARK,
    "=============",
    "",
    `Kernel:  ${kernel ?? "?"}`,
    `CPUs:    ${cpus ?? "?"}`,
    `Memory:  ${mem ?? "?"}`,
    `Disk:    ${disk ?? "?"}`,
    "",
    `Written by an agent on Capsulate, ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    "",
  ].join("\n");
}

// show slows the agent's input to a pace a person can follow and hands the watcher a link.
async function show(box: Capsule, hooks: Hooks): Promise<void> {
  await box.setPace("natural");
  const link = await box.consoleLink({
    mode: "control",
  });
  await hooks.onLink(link.url, box.id);
}

// openEditor opens Mousepad through the Application Finder, found by its name.
async function openEditor(box: Capsule): Promise<void> {
  const finder = await box.findAndClick({
    role: "button",
    name: "Application Finder",
  });
  await offTheButton(box, finder);
  await sleep(1500);
  await box.type("mousepad");
  await sleep(500);
  await box.key(["Return"]);
  await box.waitElement({ role: "text" }, { timeoutMs: 15_000 });
  await sleep(800);
}

// waitForDialog waits for the file chooser itself, or the path would land in the document.
async function waitForDialog(box: Capsule): Promise<void> {
  const dialog = await box.waitElement({ role: "file chooser" }, { timeoutMs: 10_000 }).catch(() => ({ found: false }));
  if (!dialog.found) await sleep(2000);
}

// desktopReady waits until the restored desktop's panel answers: it boots from the checkpoint's disk.
async function desktopReady(box: Capsule, timeoutMs = 180_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      const w = await box.waitElement({ role: "button", name: "Application Finder" }, { timeoutMs: 10_000 });
      if (w.found) return;
    } catch {
      // The guest is still starting.
    }
    if (Date.now() > end) throw new Error("the restored desktop did not come up");
    await sleep(2000);
  }
}

// openReport opens the report in the same editor, the way it was saved: Mousepad from the Application
// Finder, then its Open dialog with the path typed in. (The finder runs no command with arguments: typing
// "mousepad <file>" there only left the finder open.) If that window does not come, it opens the file with
// the desktop's own handler (a word processor).
async function openReport(box: Capsule): Promise<void> {
  await openEditor(box);
  await box.waitFor("window", { window: "Mousepad", timeoutMs: 15_000 });
  await box.key(["ctrl+o"]);
  await waitForDialog(box);
  await box.key(["ctrl+l"]);
  await box.type(REPORT);
  await sleep(300);
  await box.key(["Return"]);
  const w = await box.waitFor("window", { window: "report.txt", timeoutMs: 10_000 });
  if (w.met) return;
  await box.open(REPORT, { kind: "file", waitMs: 20_000 });
  await box.waitFor("window", { window: "report.txt", timeoutMs: 10_000 });
}

// offTheButton moves the pointer up off a button it clicked, or the button's tooltip stays on screen.
async function offTheButton(box: Capsule, button: { cx: number; cy: number }): Promise<void> {
  await box.move(button.cx, Math.max(0, button.cy - 300));
}
