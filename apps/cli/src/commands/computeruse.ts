import type { Command } from "commander";
import { readFileSync, writeFileSync } from "node:fs";
import type { AudioCaptureOptions, ElementSelector, PenOptions, TouchOptions, RunChanges, RunResult, RunTotals, ScreenshotResult, UINode, UITreeResult } from "@capsulate/sdk";
import { withClient } from "./_shared.js";
import { result, success, info, out, isJsonMode, table, trunc, fmtBytes } from "../output.js";

// Shared --shot flags: capture a screenshot after an input verb (act→observe in one call).
type ShotOpts = { shot?: boolean; shotDelay?: number; shotOut?: string };

function withShotOptions(cmd: Command): Command {
  return cmd
    .option("-s, --shot", "Capture a screenshot after the action and return it")
    .option("--shot-delay <ms>", "Settle delay (ms) before that screenshot (max 10000)", (v) => parseInt(v, 10))
    .option("--shot-out <file>", "Save the post-action screenshot PNG to this file");
}

function shotArgs(o: ShotOpts): { screenshot?: boolean; screenshotDelayMs?: number } {
  return { screenshot: o.shot, screenshotDelayMs: o.shotDelay };
}

function emitShot(
  r: { screenshot?: { imageB64?: string; width?: number; height?: number } },
  o: ShotOpts,
): void {
  if (!o.shot || !r.screenshot?.imageB64) return;
  const dims = `${r.screenshot.width ?? "?"}x${r.screenshot.height ?? "?"}`;
  if (o.shotOut) {
    writeFileSync(o.shotOut, Buffer.from(r.screenshot.imageB64, "base64"));
    success(`Saved post-action screenshot to ${o.shotOut} (${dims})`);
  } else {
    info(`(captured post-action screenshot ${dims}; base64 is in --json output)`);
  }
}

export function registerComputerUse(program: Command): void {
  program
    .command("shot <id>")
    .alias("screenshot")
    .description("Capture a desktop screenshot (computer-use)")
    .option("-o, --out <file>", "Save the image to a file instead of printing base64")
    .option("--format <format>", "png (default) | jpeg (smaller)")
    .option("--quality <n>", "JPEG quality, 1 to 100 (default 75)", (v) => parseInt(v, 10))
    .option("--scale <f>", "Shrink the image to this fraction of the screen, 0.1 to 1", (v) => parseFloat(v))
    .option("--region <x,y,w,h>", "Only this rectangle of the screen, in pixels")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ out?: string; format?: string; quality?: number; scale?: number; region?: string }>();
        if (local.format && local.format !== "png" && local.format !== "jpeg") throw new Error("--format must be png or jpeg");
        const s = await client.capsules.screenshot(id, {
          format: local.format as "png" | "jpeg" | undefined,
          quality: local.quality,
          scale: local.scale,
          ...parseRegion(local.region),
        });
        if (local.out) {
          writeFileSync(local.out, Buffer.from(s.imageB64 ?? "", "base64"));
          success(`Saved screenshot to ${local.out} (${shotSize(s)})`);
        } else if (isJsonMode()) {
          out(s);
        } else {
          process.stdout.write((s.imageB64 ?? "") + "\n");
        }
      }),
    );

  withShotOptions(
    program
      .command("click <id> <x> <y>")
      .description("Click at (x,y) (computer-use)")
      .option("-b, --button <button>", "left | right | middle", "left")
      .option("-c, --count <n>", "Click count (2 = double)", (v) => parseInt(v, 10), 1),
  ).action((id: string, x: string, y: string, _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<{ button?: any; count?: number } & ShotOpts>();
      const r = await client.capsules.click(id, num(x), num(y), {
        button: local.button,
        count: local.count,
        ...shotArgs(local),
      });
      result(r, () => `✓ clicked ${local.button ?? "left"} at (${x},${y})`);
      emitShot(r, local);
    }),
  );

  withShotOptions(
    program.command("move <id> <x> <y>").description("Move the cursor to (x,y)"),
  ).action((id: string, x: string, y: string, _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<ShotOpts>();
      const r = await client.capsules.move(id, num(x), num(y), shotArgs(local));
      result(r, () => `✓ moved to (${x},${y})`);
      emitShot(r, local);
    }),
  );

  withShotOptions(
    program.command("scroll <id> <x> <y> <dx> <dy>").description("Scroll by (dx,dy) at (x,y)"),
  ).action((id: string, x: string, y: string, dx: string, dy: string, _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<ShotOpts>();
      const r = await client.capsules.scroll(id, num(x), num(y), num(dx), num(dy), shotArgs(local));
      result(r, () => `✓ scrolled (${dx},${dy})`);
      emitShot(r, local);
    }),
  );

  withShotOptions(
    program
      .command("drag <id> <x1> <y1> <x2> <y2>")
      .description("Drag from (x1,y1) to (x2,y2)")
      .option("-b, --button <button>", "left | right | middle", "left"),
  ).action((id: string, x1: string, y1: string, x2: string, y2: string, _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<{ button?: any } & ShotOpts>();
      const r = await client.capsules.drag(id, num(x1), num(y1), num(x2), num(y2), local.button, shotArgs(local));
      result(r, () => `✓ dragged (${x1},${y1})→(${x2},${y2})`);
      emitShot(r, local);
    }),
  );

  // Decision 55: a drag along a path of points (curves, circles, any shape a hand draws).
  withShotOptions(
    program
      .command("stroke <id> <points...>")
      .description("Drag along a path of x,y points, e.g. cap stroke <id> 100,200 150,180 200,220 --smooth")
      .option("-b, --button <button>", "left | right | middle", "left")
      .option("--smooth", "Draw a curve through the points")
      .option("--closed", "Return to the first point")
      .option("--step-ms <ms>", "Pause between points (default 8)", (v) => parseInt(v, 10)),
  ).action((id: string, points: string[], _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<{ button?: any; smooth?: boolean; closed?: boolean; stepMs?: number } & ShotOpts>();
      const path = points.map((p) => {
        const m = /^(-?\d+),(-?\d+)$/.exec(p.trim());
        if (!m) throw new Error(`a point is x,y in pixels: ${p}`);
        return [Number(m[1]), Number(m[2])] as [number, number];
      });
      const r = await client.capsules.stroke(id, path, { smooth: local.smooth, closed: local.closed, stepMs: local.stepMs, button: local.button, ...shotArgs(local) });
      result(r, () => `✓ stroke through ${path.length} points${local.smooth ? " (smooth)" : ""}`);
      emitShot(r, local);
    }),
  );

  // FEAT-76: the capsule's tablet pen (pressure, tilt, hover, the eraser), for drawing and handwriting apps.
  withShotOptions(
    program
      .command("pen <id> [points...]")
      .description("Draw with the tablet pen along x,y points, e.g. cap pen <id> 100,200 300,240.5 --pressure 0.2,0.9 --taper 0.15")
      .option("--samples <file>", "A JSON file with the stroke's samples [{x, y, t, pressure, ...}] instead of points")
      .option("--eraser", "Use the eraser end")
      .option("--smooth", "Draw a curve through the points")
      .option("--closed", "Return to the first point")
      .option("--hover", "Move above the screen without touching")
      .option("--pressure <values>", "0 to 1, or comma-separated values spread along the path")
      .option("--taper <in[,out]>", "Thin ends: the share of the path the pressure ramps over (0 to 0.5)")
      .option("--tilt <x[,y]>", "Tilt in degrees, -90 to 90")
      .option("--buttons <list>", "Barrel buttons held, e.g. 1 or 1,2")
      .option("--speed <px>", "Pixels a second along the path (default 600)", Number)
      .option("--hold-ms <ms>", "Keep still at the end before lifting (a long press)", (v) => parseInt(v, 10))
      .option("--stay", "Leave the pen hovering after the stroke")
      .option("--phone", "Draw on the phone of an Android capsule, in the phone's pixels (a stylus)"),
  ).action((id: string, points: string[], _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<
        {
          samples?: string;
          eraser?: boolean;
          smooth?: boolean;
          closed?: boolean;
          hover?: boolean;
          pressure?: string;
          taper?: string;
          tilt?: string;
          buttons?: string;
          speed?: number;
          holdMs?: number;
          stay?: boolean;
          phone?: boolean;
        } & ShotOpts
      >();
      const nums = (v: string, what: string) =>
        v.split(",").map((x) => {
          const n = Number(x.trim());
          if (!Number.isFinite(n)) throw new Error(`${what} takes numbers: ${v}`);
          return n;
        });
      const opts: PenOptions = { tool: local.eraser ? "eraser" : undefined, stay: local.stay, ...shotArgs(local) };
      if (local.samples) {
        if (points.length) throw new Error("give points or --samples, not both");
        opts.samples = JSON.parse(readFileSync(local.samples, "utf8"));
      } else {
        if (!points.length) throw new Error("give x,y points or --samples <file>");
        opts.path = points.map((p) => {
          const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(p.trim());
          if (!m) throw new Error(`a point is x,y in pixels: ${p}`);
          return [Number(m[1]), Number(m[2])] as [number, number];
        });
        Object.assign(opts, { smooth: local.smooth, closed: local.closed, hover: local.hover, speed: local.speed, holdMs: local.holdMs });
        if (local.pressure) opts.pressure = nums(local.pressure, "--pressure");
        if (local.taper) {
          const [tin, tout] = nums(local.taper, "--taper");
          opts.taper = { in: tin, out: tout ?? tin };
        }
        if (local.tilt) {
          const [tx, ty] = nums(local.tilt, "--tilt");
          opts.tiltX = tx;
          if (ty !== undefined) opts.tiltY = ty;
        }
        if (local.buttons) opts.buttons = nums(local.buttons, "--buttons");
      }
      const r = local.phone ? await client.capsules.phone(id).pen(opts) : await client.capsules.pen(id, opts);
      result(r, () => {
        let line = `✓ pen${local.phone ? " (phone)" : ""}: ${r.samples} samples in ${r.durationMs} ms`;
        if (r.ignored?.length) line += ` (not taken here: ${r.ignored.join(", ")})`;
        if (r.reduced?.length) line += ` (coarser here: ${r.reduced.join(", ")})`;
        return line;
      });
      emitShot(r, local);
    }),
  );

  // FEAT-90: the capsule's touch screen, up to ten fingers.
  withShotOptions(
    program
      .command("touch <id> <gesture> [at]")
      .description(
        "Touch the screen: tap, double_tap, long_press, swipe, pinch or rotate at x,y, e.g. cap touch <id> pinch 640,400 --scale 2, " +
          "cap touch <id> swipe 640,600 --dy -300 --fingers 2; or cap touch <id> contacts --contacts <file>",
      )
      .option("--fingers <n>", "Fingers side by side (tap, double_tap, long_press, swipe)", (v) => parseInt(v, 10))
      .option("--dx <px>", "A swipe's distance across", Number)
      .option("--dy <px>", "A swipe's distance down (negative is up)", Number)
      .option("--scale <f>", "A pinch's end spread over its start (2 zooms in, 0.5 out)", Number)
      .option("--degrees <deg>", "A rotation's turn, clockwise", Number)
      .option("--spread <px>", "Distance between a pinch's or rotation's fingers at the start (default 200)", Number)
      .option("--angle <deg>", "Direction of the line through a pinch's or rotation's fingers", Number)
      .option("--contacts <file>", "A JSON file with the fingers [{path: [[x, y], ...], startMs, durationMs}] (gesture: contacts)")
      .option("--speed <px>", "Pixels a second a finger moves (default 1000)", Number)
      .option("--duration-ms <ms>", "A gesture's time", (v) => parseInt(v, 10))
      .option("--hold-ms <ms>", "A tap's touch, a long press's length, or a pause at a swipe's end", (v) => parseInt(v, 10))
      .option("--phone", "Touch the phone of an Android capsule, in the phone's pixels"),
  ).action((id: string, gesture: string, at: string | undefined, _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<
        {
          fingers?: number;
          dx?: number;
          dy?: number;
          scale?: number;
          degrees?: number;
          spread?: number;
          angle?: number;
          contacts?: string;
          speed?: number;
          durationMs?: number;
          holdMs?: number;
          phone?: boolean;
        } & ShotOpts
      >();
      const opts: TouchOptions = { speed: local.speed, ...shotArgs(local) };
      if (gesture === "contacts") {
        if (!local.contacts) throw new Error("give --contacts <file> with the fingers");
        opts.contacts = JSON.parse(readFileSync(local.contacts, "utf8"));
      } else {
        const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec((at ?? "").trim());
        if (!m) throw new Error(`a gesture needs its point as x,y in pixels: ${at ?? "(none)"}`);
        Object.assign(opts, {
          gesture: gesture as TouchOptions["gesture"],
          x: Number(m[1]),
          y: Number(m[2]),
          fingers: local.fingers,
          dx: local.dx,
          dy: local.dy,
          scale: local.scale,
          degrees: local.degrees,
          spread: local.spread,
          angle: local.angle,
          durationMs: local.durationMs,
          holdMs: local.holdMs,
        });
      }
      const r = local.phone ? await client.capsules.phone(id).touch(opts) : await client.capsules.touch(id, opts);
      result(
        r,
        () =>
          `✓ touch${local.phone ? " (phone)" : ""}: ${r.contacts} finger${r.contacts === 1 ? "" : "s"}, ${r.samples} samples in ${r.durationMs} ms`,
      );
      emitShot(r, local);
    }),
  );

  // FEAT-88: the capsule's ears and voice.
  program
    .command("capture-audio <id> <seconds>")
    .description(
      "Record what the capsule's speaker plays: the next seconds, or with --from last the seconds just before, e.g. " +
        "cap capture-audio <id> 5 --out heard.wav",
    )
    .option("--from <when>", "next (default) or last")
    .option("--rate <hz>", "8000, 16000 (default), 24000, 44100 or 48000; last is 16000", (v) => parseInt(v, 10))
    .option("--out <file>", "Write the WAV here")
    .action((id: string, seconds: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ from?: string; rate?: number; out?: string }>();
        const s = Number(seconds);
        if (!Number.isFinite(s) || s <= 0) throw new Error(`seconds must be a number: ${seconds}`);
        if (local.from && local.from !== "next" && local.from !== "last") throw new Error("--from is next or last");
        const opts: AudioCaptureOptions = { seconds: s };
        if (local.from) opts.from = local.from as AudioCaptureOptions["from"];
        if (local.rate) opts.rate = local.rate as AudioCaptureOptions["rate"];
        const { bytes, ...r } = await client.capsules.captureAudio(id, opts);
        if (local.out && bytes) writeFileSync(local.out, bytes);
        const shown = local.out ? { ...r, audio: undefined, file: local.out } : r;
        result(shown, () =>
          `✓ ${r.from} ${r.durationMs} ms: ${r.silent ? "silence" : `sound, peak ${r.peakDb} dBFS, rms ${r.rmsDb} dBFS`}` +
          (local.out ? `, saved to ${local.out}` : ""),
        );
      }),
    );

  program
    .command("play-to-mic <id> <file>")
    .description("Play a sound file (WAV, MP3, Ogg, Opus, FLAC; at most 1.5 MB and 60 s) into the capsule's microphone")
    .option("--no-wait", "Answer once it starts instead of when it has played")
    .action((id: string, file: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ wait?: boolean }>();
        const r = await client.capsules.playToMic(id, new Uint8Array(readFileSync(file)), local.wait === false ? { wait: false } : {});
        result(r, () => `✓ played ${r.durationMs} ms into the microphone${r.waited ? "" : " (still playing)"}`);
      }),
    );

  withShotOptions(
    program.command("type <id> <text>").description("Type text (computer-use)"),
  ).action((id: string, text: string, _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<ShotOpts>();
      const r = await client.capsules.type(id, text, shotArgs(local));
      result(r, () => `✓ typed ${text.length} chars`);
      emitShot(r, local);
    }),
  );

  withShotOptions(
    program
      .command("key <id> <keys...>")
      .description("Press key(s) / chord, e.g. cap key sess-123 ctrl c; --hold-ms 500 holds each one down")
      .option("--hold-ms <ms>", "Hold each key or chord down this long before releasing it", (v) => parseInt(v, 10)),
  ).action((id: string, keys: string[], _o, command: Command) =>
    withClient(command, async (client) => {
      const local = command.opts<{ holdMs?: number } & ShotOpts>();
      const r = await client.capsules.key(id, keys, { ...(local.holdMs ? { holdMs: local.holdMs } : {}), ...shotArgs(local) });
      result(r, () => `✓ pressed ${keys.join("+")}${local.holdMs ? ` (held ${local.holdMs} ms)` : ""}`);
      emitShot(r, local);
    }),
  );

  // ── deep computer-use (Phase CU): structured introspection + rich primitives ──

  program
    .command("ui-tree <id>")
    .description("Dump the accessibility tree of a desktop capsule (roles, names, click points)")
    .option("-d, --depth <n>", "Maximum tree depth", (v) => parseInt(v, 10))
    .option("--window <title>", "Only the window whose title contains this text")
    .option("--all", "Include every node, not just the interesting (interactive/labelled) ones")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ depth?: number; window?: string; all?: boolean }>();
        const r = await client.capsules.uiTree(id, {
          maxDepth: local.depth,
          window: local.window,
          interesting: !local.all,
        });
        result(r, (d: UITreeResult) => renderTree(d));
      }),
    );

  program
    .command("find <id>")
    .description("Find on-screen elements by role / name / text; each match has a click point (cx, cy)")
    .option("--role <role>", "Accessible role, e.g. button")
    .option("--name <name>", "Accessible name (substring unless --exact)")
    .option("--text <text>", "Match the name OR the value text")
    .option("--exact", "Require an exact match instead of a substring")
    .option("--state <state>", "Require a state, e.g. enabled | visible | focused")
    .option("--limit <n>", "Maximum number of matches", (v) => parseInt(v, 10))
    .option("--window <title>", "Search only the window whose title contains this text")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<SelectorOpts & { limit?: number; window?: string }>();
        const r = await client.capsules.findElement(id, selectorFrom(local), {
          limit: local.limit,
          window: local.window,
        });
        result(r, (d: any) =>
          !d.matches?.length
            ? "(no matches)"
            : table(
                d.matches.map((m: any) => ({
                  role: m.role,
                  name: trunc(m.name, 40),
                  cx: m.cx,
                  cy: m.cy,
                  size: `${m.w}x${m.h}`,
                  states: (m.states ?? []).join(","),
                })),
                ["role", "name", "cx", "cy", "size", "states"],
              ),
        );
      }),
    );

  program
    .command("wait <id>")
    .description("Wait until an element appears on screen (exit 1 if it does not within --timeout)")
    .option("--name <name>", "Accessible name (substring unless --exact)")
    .option("--role <role>", "Accessible role, e.g. dialog")
    .option("--text <text>", "Match the name OR the value text")
    .option("--exact", "Require an exact match instead of a substring")
    .option("--state <state>", "Require a state, e.g. enabled | visible | focused")
    .option("--timeout <ms>", "Give up after this many milliseconds", (v) => parseInt(v, 10))
    .option("--window <title>", "Search only the window whose title contains this text")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<SelectorOpts & { timeout?: number; window?: string }>();
        const r = await client.capsules.waitElement(id, selectorFrom(local), {
          timeoutMs: local.timeout,
          window: local.window,
        });
        if (!r.found) {
          if (isJsonMode()) out(r);
          else info(`Not found after ${r.waitedMs ?? "?"}ms: ${describeSelector(local)}`);
          process.exitCode = 1;
          return;
        }
        result(r, (d: any) => {
          const e = d.element ?? {};
          return `✓ found ${e.role ?? "element"}${e.name ? ` "${e.name}"` : ""} at (${e.cx},${e.cy}) after ${d.waitedMs ?? "?"}ms`;
        });
      }),
    );

  const clip = program.command("clipboard").description("Read or write the desktop clipboard");
  clip
    .command("get <id>")
    .description("Print the clipboard text")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.clipboardGet(id);
        result(r, (d: any) => d.text ?? "");
      }),
    );
  clip
    .command("set <id> <text>")
    .description("Put text on the clipboard")
    .action((id: string, text: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.clipboardSet(id, text);
        result(r, () => `✓ clipboard set (${text.length} chars)`);
      }),
    );

  program
    .command("windows <id>")
    .description("List top-level windows (id, title, bounds, active)")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.windowList(id);
        result(r, (d: any) =>
          table(
            (d.windows ?? []).map((w: any) => ({
              id: w.id,
              title: trunc(w.title, 60),
              active: w.active ? "*" : "",
              bounds: `${w.x},${w.y} ${w.w}x${w.h}`,
            })),
            ["id", "title", "active", "bounds"],
          ),
        );
      }),
    );

  program
    .command("focus <id>")
    .description("Raise and focus a window by title or id")
    .option("--title <title>", "Window title (substring)")
    .option("--id <windowId>", "Window id from `cap windows`")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ title?: string; id?: string }>();
        if (!local.title && !local.id) throw new Error("Give --title <text> or --id <windowId>.");
        const r = await client.capsules.windowFocus(id, { id: local.id, title: local.title });
        result(r, () => `✓ focused ${local.title ? `"${local.title}"` : local.id}`);
      }),
    );

  program
    .command("ocr <id>")
    .description("Recognize text on screen (for text not exposed in the accessibility tree)")
    .option("--region <x,y,w,h>", "Only this rectangle, in pixels")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ region?: string }>();
        const r = await client.capsules.ocr(id, parseRegion(local.region));
        result(r, (d: any) => d.text ?? "");
      }),
    );

  program
    .command("pixel <id> <x> <y>")
    .description("Read a pixel's colour (#rrggbb)")
    .action((id: string, x: string, y: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.pixel(id, parseInt(x, 10), parseInt(y, 10));
        result(r, (d: any) => `${d.color}  (r ${d.r}, g ${d.g}, b ${d.b})`);
      }),
    );

  program
    .command("menus <id>")
    .description("List every menu of the focused window with its items (opens each menu, then closes it)")
    .option("--window <title>", "The window whose title contains this")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ window?: string }>();
        const r = await client.capsules.menus(id, local.window);
        result(r, (d: any) =>
          [
            `Menus of ${d.window ?? "the focused window"}:`,
            ...d.menus.flatMap((m: any) => [
              `${m.name}${m.enabled ? "" : " (disabled)"}`,
              ...(m.items ?? []).map(
                (it: any) => `  ${it.name}${it.submenu ? " >" : ""}${it.checked ? " [x]" : ""}${it.enabled ? "" : " (disabled)"}`,
              ),
            ]),
          ].join("\n"),
        );
      }),
    );

  program
    .command("trace <id>")
    .description("Show the structured action trace (every interaction this run, in order)")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.trace(id);
        result(r, (d: any) =>
          !d.events?.length
            ? "(no events)"
            : table(
                d.events.map((e: any) => ({
                  at: e.at,
                  action: e.action,
                  detail: trunc(JSON.stringify(e.detail ?? {}), 80),
                })),
                ["at", "action", "detail"],
              ),
        );
      }),
    );

  program
    .command("result <id>")
    .description("Show a run's result: each step with its check, the verdict and the recording (kept after the capsule ends)")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.result(id);
        result(r, (d: RunResult) => renderResult(d));
      }),
    );

  program
    .command("changes <id>")
    .description("Show what a run changed on the computer: files, settings and packages since it began (a launch with a receipt)")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.changes(id);
        result(r, (d: RunChanges) => renderChanges(d));
      }),
    );

  program
    .command("undo <id>")
    .description("Undo a run: a fresh capsule from the same starting point and settings replaces this one (not persistent computers)")
    .option("-w, --wait", "Wait until the fresh capsule is ACTIVE")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ wait?: boolean }>();
        const c = await client.capsules.undo(id);
        if (local.wait) await c.waitUntilActive();
        result(
          c.data,
          (d: any) =>
            `✓ Undone: fresh capsule ${d.sessionId} (${d.status}) as ${id} was before the run\n` +
            `  ${id} is destroyed; use ${d.sessionId} from here on` +
            (d.resultUrl ? `\n  result ${d.resultUrl}` : ""),
        );
      }),
    );

  // ── checkpoint / rollback (Phase CU.3): snapshot-backed safety net for agents ──

  const cp = program.command("checkpoint").description("Checkpoint a capsule's disk so an agent can roll back");
  cp.command("create <id>", { isDefault: true })
    .description("Capture a checkpoint (prints its id); `cap checkpoint <id>` is the same")
    .option("-n, --name <name>", "Checkpoint name")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ name?: string }>();
        const s = await client.capsules.checkpoint(id, { name: local.name });
        if (isJsonMode()) {
          out(s);
          return;
        }
        process.stdout.write(`${s.id}\n`);
        success(`Checkpoint ${s.id}${s.name ? ` "${s.name}"` : ""} captured (${fmtBytes(s.bytes)})`);
      }),
    );
  cp.command("list <id>")
    .description("List a capsule's checkpoints")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.capsules.listCheckpoints(id);
        result(list, (rows: any[]) =>
          table(
            rows.map((s) => ({
              id: s.id,
              name: s.name ?? "",
              size: fmtBytes(s.bytes),
              created: String(s.createdAt ?? "").slice(0, 19),
            })),
            ["id", "name", "size", "created"],
          ),
        );
      }),
    );

  program
    .command("rollback <id> <checkpointId>")
    .description("Restore a checkpoint into a fresh capsule (the current capsule is destroyed unless --keep; at your plan's capsule limit, as on Free, the restore always replaces it)")
    .option("-s, --size <size>", "Size of the restored capsule (default: same as the current one)")
    .option("--keep", "Keep the current capsule running instead of destroying it (not at your plan's capsule limit)")
    .option("-w, --wait", "Wait until the restored capsule is ACTIVE")
    .action((id: string, checkpointId: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ size?: string; keep?: boolean; wait?: boolean }>();
        const c = await client.capsules.rollback(id, checkpointId, {
          size: local.size,
          destroyCurrent: !local.keep,
        });
        if (local.wait) await c.waitUntilActive();
        result(
          c.data,
          (d: any) =>
            `✓ Rolled back to ${checkpointId}: new capsule ${d.sessionId} (${d.status})` +
            (local.keep ? "" : `\n  ${id} was destroyed; use ${d.sessionId} from here on`),
        );
      }),
    );
}

export type SelectorOpts = { role?: string; name?: string; text?: string; exact?: boolean; state?: string };

export function selectorFrom(o: SelectorOpts): ElementSelector {
  if (!o.role && !o.name && !o.text) throw new Error("Give at least one of --role, --name or --text.");
  const sel: ElementSelector = {};
  if (o.role) sel.role = o.role;
  if (o.name) sel.name = o.name;
  if (o.text) sel.text = o.text;
  if (o.exact) sel.exact = true;
  if (o.state) sel.state = o.state;
  return sel;
}

export function describeSelector(o: SelectorOpts): string {
  return [o.role && `role=${o.role}`, o.name && `name="${o.name}"`, o.text && `text="${o.text}"`, o.state && `state=${o.state}`]
    .filter(Boolean)
    .join(" ");
}

function parseRegion(s?: string): { x?: number; y?: number; w?: number; h?: number } | undefined {
  if (!s) return undefined;
  const parts = s.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Expected --region x,y,w,h (four numbers), got "${s}"`);
  }
  const [x, y, w, h] = parts as [number, number, number, number];
  return { x, y, w, h };
}

/** A screenshot's size and, when scaled or partial, how it maps to the screen (x = region x + x / scale). */
function shotSize(s: ScreenshotResult): string {
  const r = s.region;
  return `${s.width ?? "?"}x${s.height ?? "?"}` + (s.scale ? `, scale ${s.scale}` : "") + (r ? `, region ${r.x},${r.y} ${r.w}x${r.h}` : "");
}

/** A run's result in a terminal (FEAT-43): the verdict, the steps with their checks, the recordings. */
export function renderResult(d: RunResult): string {
  const c = d.checks ?? { total: 0, passed: 0, failed: 0, verdict: "none" };
  const verdict =
    c.total === 0
      ? "· No checks ran"
      : c.failed === 0
        ? `✓ ${c.total === 1 ? "The check held" : `All ${c.total} checks held`}`
        : `✗ ${c.failed} of ${c.total} check${c.total === 1 ? "" : "s"} failed`;
  const lines = [
    verdict,
    `  capsule ${d.sessionId}  ${d.templateId ?? ""}  ${d.active ? "running" : `ended (${d.status})`}${d.recording ? "  recording the screen" : ""}`,
  ];
  if (d.resultUrl) lines.push(`  result ${d.resultUrl}`);
  if (d.totals) lines.push(`  ${totalsLine(d.totals)}`);
  const steps = d.steps ?? [];
  lines.push("", `Steps (${steps.length}${d.stepsFrom && d.stepsFrom !== "none" ? `, ${d.stepsFrom}` : ""}${d.truncated ? ", the last 2000" : ""}):`);
  if (steps.length === 0) lines.push("  (none)");
  for (const e of steps) {
    const det = (e.detail ?? {}) as Record<string, any>;
    const time = (e.at ?? "").slice(11, 19);
    if (e.action === "capsule_actions") {
      const why = det.stopReason ? `, stopped: ${det.stopReason}` : "";
      lines.push(`  ${time}  run actions  ${det.completed ?? 0} of ${det.total ?? 0} steps${why}`);
      for (const s of Array.isArray(det.steps) ? det.steps : []) {
        const check = s.check ? `  check ${s.check.do} ${s.check.ok ? "held" : "failed"}` : "";
        lines.push(`            ${s.ok ? "✓" : "✗"} ${s.do} ${s.ms} ms${s.code ? ` ${s.code}` : ""}${check}`);
      }
      continue;
    }
    const what = det.cmd ?? det.path ?? det.url ?? det.name ?? "";
    lines.push(`  ${time}  ${e.action.replace(/^capsule_/, "").replace(/_/g, " ")}  ${trunc(String(what), 80)}`.trimEnd());
  }
  const recs = d.recordings ?? [];
  if (recs.length) {
    lines.push("", "Recordings:");
    for (const r of recs) {
      lines.push(`  ${r.id}  ${r.kind ?? ""}  ${fmtBytes(Number(r.bytes ?? 0))}${r.expiresAt ? `  deleted on ${String(r.expiresAt).slice(0, 10)}` : ""}`);
    }
  }
  if (d.runs?.length) {
    lines.push("", "Skill runs:");
    for (const run of d.runs as any[]) lines.push(`  ${run.runId}  ${run.status}  ${run.skillName ?? ""}`.trimEnd());
  }
  if (d.changes) lines.push("", renderChanges(d.changes));
  else if (d.receipt) lines.push("", `What changed: cap changes ${d.sessionId}`);
  if (d.undo?.to) lines.push("", `Undone: the computer continues as ${d.undo.to}`);
  else if (d.undo?.of) lines.push("", `This capsule is the undo of ${d.undo.of}`);
  if (d.undo?.available) lines.push(`  cap undo ${d.sessionId} puts the computer back as it was before the run`);
  return lines.join("\n");
}

/** A run's totals in one line: "ran 41 min · 2,500 actions · a person took the screen 2 times". */
export function totalsLine(t: RunTotals): string {
  const s = Math.round((t.durationMs ?? 0) / 1000);
  const ran = s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
  const n = t.takeovers ?? 0;
  const took = n === 0 ? "no person took the screen" : `a person took the screen ${n === 1 ? "once" : `${n.toLocaleString("en-US")} times`}`;
  return `ran ${ran} · ${(t.actions ?? 0).toLocaleString("en-US")} action${t.actions === 1 ? "" : "s"} · ${took}${t.partial ? " (counts may miss steps)" : ""}`;
}

/** A receipt: one line per file, folder of files, setting or package. */
export function renderChanges(d: RunChanges): string {
  const n = d.counts ?? { files: 0, settings: 0, packages: 0 };
  const lines = [`What changed${d.final ? "" : " so far"} (${n.files} files, ${n.settings} settings, ${n.packages} packages${d.truncated ? ", cut to 200 a list" : ""}):`];
  if (n.files + n.settings + n.packages === 0) lines.push("  nothing");
  const mark = (c: string) => (c === "added" ? "+" : c === "removed" ? "-" : "~");
  for (const f of [...(d.files ?? []), ...(d.settings ?? [])]) {
    lines.push(`  ${mark(f.change)} ${f.path}${f.files ? `  (${f.files} files)` : ""}`);
  }
  for (const p of d.packages ?? []) {
    const v = p.change === "upgraded" && p.from ? `${p.from} -> ${p.version}` : (p.version ?? "");
    lines.push(`  ${p.change === "upgraded" ? "^" : mark(p.change)} ${p.kind} ${p.name} ${v}`.trimEnd());
  }
  return lines.join("\n");
}

function renderTree(d: UITreeResult): string {
  const lines: string[] = [
    `backend: ${d.backend}` +
      (d.nodeCount != null ? `  nodes: ${d.nodeCount}` : "") +
      (d.truncated ? "  (truncated)" : ""),
  ];
  const walk = (n: UINode, depth: number) => {
    const name = n.name ? ` "${trunc(n.name, 60)}"` : "";
    const value = n.value ? ` = ${JSON.stringify(trunc(n.value, 40))}` : "";
    lines.push(`${"  ".repeat(depth)}${n.role}${name}${value}  @(${n.cx},${n.cy})`);
    for (const c of n.children ?? []) walk(c, depth + 1);
  };
  for (const r of d.roots ?? []) walk(r, 0);
  if (lines.length === 1) lines.push("(empty tree)");
  return lines.join("\n");
}

function num(s: string): number {
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Expected a number, got "${s}"`);
  return n;
}
