#!/usr/bin/env node
// @capsulate/mcp — the Capsulate Model Context Protocol server.
//
// Exposes capsule tools (launch / exec / run / files / computer-use / snapshot /
// destroy) over stdio so any MCP client — Claude Desktop, Cursor, Windsurf,
// Antigravity, etc. — can drive isolated cloud sandboxes. Credentials come from
// the environment:
//
//   CAPSULATE_API_KEY       (required)   a cap_live_ key from the dashboard
//   CAPSULATE_API_KEY_FILE  (optional)   instead of the key itself: a file holding the key, either the
//                                        bare key or a CAPSULATE_API_KEY=... line (keeps the key out of
//                                        MCP config files)
//   CAPSULATE_BASE_URL      (optional)   defaults to https://api.capsulate.dev
//   CAPSULATE_TEAM_ID       (optional)   defaults to the key's team

import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Capsulate, CapsulateError, DESKTOP_SCREEN_SIZES, type DesktopScreenSize, type ScreenshotResult } from "@capsulate/sdk";
import { registerLiveTools, LIVE_INSTRUCTIONS, WORK_INSTRUCTIONS } from "./tools-live.js";
import { LOGIN_NOTE, withoutLogin } from "./secrets.js";
import { registerBrowserTools, BROWSER_INSTRUCTIONS } from "./tools-browser.js";
import { registerActionTools, ACTIONS_INSTRUCTIONS } from "./tools-actions.js";
import { registerPhoneTools, PHONE_INSTRUCTIONS } from "./tools-phone.js";
import { registerInboxTool, registerLessonTool, registerRunTools, registerSkillTools, SKILLS_INSTRUCTIONS } from "./tools-skills.js";

/// keyFromFile reads CAPSULATE_API_KEY_FILE: a bare key, or a dotenv-style CAPSULATE_API_KEY=... line.
function keyFromFile(file: string | undefined): string | undefined {
  if (!file) return undefined;
  try {
    const raw = readFileSync(file, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*CAPSULATE_API_KEY\s*=\s*(.+?)\s*$/);
      if (m) return m[1].replace(/^["']|["']$/g, "");
    }
    const bare = raw.trim();
    return bare && !/\s/.test(bare) && !bare.includes("=") ? bare : undefined;
  } catch {
    process.stderr.write(`[capsulate-mcp] could not read CAPSULATE_API_KEY_FILE (${file}).\n`);
    return undefined;
  }
}

const apiKey = process.env.CAPSULATE_API_KEY || keyFromFile(process.env.CAPSULATE_API_KEY_FILE);
if (!apiKey) {
  process.stderr.write(
    "[capsulate-mcp] CAPSULATE_API_KEY is not set. Create a key in the dashboard (Settings → API & Keys) and set it in your MCP client config.\n",
  );
  process.exit(1);
}

const cap = new Capsulate({
  apiKey,
  baseUrl: process.env.CAPSULATE_BASE_URL,
  teamId: process.env.CAPSULATE_TEAM_ID,
  userAgent: "capsulate-mcp/0.9.1",
});

const server = new McpServer({ name: "capsulate", version: "0.9.1" }, { instructions: `${WORK_INSTRUCTIONS}
${LIVE_INSTRUCTIONS}
${BROWSER_INSTRUCTIONS}
${ACTIONS_INSTRUCTIONS}
${PHONE_INSTRUCTIONS}
${SKILLS_INSTRUCTIONS}` });

type TextResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

// Every answer leaves a capsule's login out, whichever tool carries a capsule record (SEC-151).
function ok(data: unknown): TextResult {
  const text = typeof data === "string" ? data : JSON.stringify(data, withoutLogin, 2);
  return { content: [{ type: "text", text }] };
}

function err(e: unknown): TextResult {
  // Phase LCU: a person holds the shared screen. Say what to do instead of a bare 409.
  if (e instanceof CapsulateError && e.isHumanInControl) {
    return {
      content: [
        {
          type: "text",
          text: "A person holds this capsule's screen right now (they took over, or you handed it to them). Your input was not sent. Call capsulate_wait_for_handback, then retry.",
        },
      ],
      isError: true,
    };
  }
  const msg =
    e instanceof CapsulateError
      ? `Capsulate error (${e.status}): ${e.message}`
      : e instanceof Error
        ? e.message
        : String(e);
  return { content: [{ type: "text", text: msg }], isError: true };
}

// withShot returns the action's confirmation line plus, when the verb was asked to
// capture a post-action screenshot, the resulting frame as image content — so the model
// gets act→observe in one tool call instead of a separate capsulate_screenshot round-trip.
function withShot(r: { screenshot?: { imageB64?: string } }, msg: string) {
  const img = r.screenshot?.imageB64;
  if (!img) return ok(msg);
  return {
    content: [
      { type: "text" as const, text: msg },
      { type: "image" as const, data: img, mimeType: "image/png" },
    ],
  };
}

// shotNote says what a screenshot shows and how a point in it maps back to the screen, since click and the other
// input verbs take screen pixels (LCU M2.6: a scaled or partial screenshot is at region x + x / scale).
function shotNote(s: ScreenshotResult): string {
  const size = `${s.width ?? "?"}x${s.height ?? "?"} ${s.format === "jpeg" ? "JPEG" : "PNG"}`;
  const scale = s.scale && s.scale !== 1 ? s.scale : 0;
  const r = s.region;
  if (!scale && !r) return `${size} of the whole screen: image pixels are screen pixels.`;
  const of = r ? `the region ${r.w}x${r.h} at (${r.x}, ${r.y})` : "the whole screen";
  const map = (o: number | undefined, v: string) => `${o ? `${o} + ` : ""}${v}${scale ? ` / ${scale}` : ""}`;
  return `${size}${scale ? ` at scale ${scale}` : ""} of ${of}: the point (x, y) in the image is (${map(r?.x, "x")}, ${map(r?.y, "y")}) on the screen.`;
}

// Shared schema fragment: opt-in post-action screenshot for the input verbs.
/** The size a launch gets when it names none (BUG-94): 1c2g, the API's default, which every plan runs. */
const DEFAULT_SIZE = "1c2g";

const shotSchema = {
  screenshot: z.boolean().optional().describe("Capture a screenshot after the action and return it"),
  screenshotDelayMs: z
    .number()
    .optional()
    .describe("Settle delay (ms) before that screenshot so it reflects the result (max 10000)"),
};

// ---- capsule lifecycle ----

server.registerTool(
  "capsulate_launch",
  {
    title: "Launch a capsule",
    description:
      "Launch a new isolated cloud sandbox (capsule) and (by default) wait until it is ready. Returns the capsule id and connection info. Use the returned sessionId for exec/files/etc. With skill, the capsule is the skill's environment (its saved template with the software set up) and the skill's setup procedure has run, so you can use its procedures right away.",
    inputSchema: {
      template: z.string().optional().describe("Template / OS / bundle id, e.g. 'ubuntu-22.04-headless' (not needed with skill)"),
      size: z.string().optional().describe("Resource size: '1c2g' by default (or the skill's), which every plan runs; free accounts run 1c512m and 1c2g, paid ones up to 8c16g"),
      skill: z.string().optional().describe("Launch a skill's environment and run its setup (a skill name from capsulate_skills)"),
      skillVersion: z.number().int().positive().optional().describe("With skill: launch this version (default the current one)"),
      region: z.string().optional().describe("Region hint; omit for automatic placement"),
      bundle: z.string().optional().describe("Software bundle id to launch from (a ready-made app set on top of the template)"),
      snapshot: z.string().optional().describe("Snapshot/template id to restore from"),
      env: z.record(z.string()).optional().describe("Environment variables to inject"),
      allow: z
        .array(z.string())
        .max(64)
        .optional()
        .describe(
          "Network allowlist: the capsule can open connections only to these IPv4 addresses, CIDR ranges and domain names, e.g. [\"pypi.org\", \"*.pythonhosted.org\", \"140.82.112.0/20\"] ([] = no internet). It resolves only the listed names. Omit for the default network. The console and computer use keep working.",
        ),
      persistent: z
        .boolean()
        .optional()
        .describe(
          "Keep this computer: no time limit, it sleeps after idleMinutes without use and wakes with its files, apps and sign-ins on the next call to it. Asleep, only its disk and memory are billed. Linux only, and only for a team whose plan includes persistent computers (otherwise refused).",
        ),
      idleMinutes: z
        .number()
        .int()
        .min(5)
        .max(1440)
        .optional()
        .describe("With persistent, minutes without use before it sleeps (default 15)"),
      record: z
        .boolean()
        .optional()
        .describe("Record the screen of a Linux desktop run from launch to the end, onto its result page. Omit for the server's default (on for desktops where the server records by default); false turns it off for this run."),
      recordFps: z
        .number()
        .int()
        .min(1)
        .max(30)
        .optional()
        .describe("The recording's frame rate, 1 to 30 frames a second (8 by default). Use 30 when the motion matters: a pen stroke, a game, a scroll."),
      receipt: z
        .boolean()
        .optional()
        .describe("Take a receipt of what the run changes on the computer (Linux): capsulate_changes reads it, and the result page shows it. Omit for the server's default (on for desktops where the server takes receipts); false takes none."),
      timezone: z.string().max(64).optional().describe("The computer's time zone, an IANA name such as Asia/Tehran or Europe/Istanbul (Linux, Windows, Android)"),
      locale: z
        .string()
        .max(16)
        .optional()
        .describe("The computer's language and formats as a language and a country, such as fa_IR, tr_TR or ja_JP (Linux; a desktop's session starts in it)"),
      keyboard: z
        .string()
        .max(48)
        .optional()
        .describe("The desktop's keyboard layout as XKB names it, such as ir, tr or de(nodeadkeys) (Linux desktops). capsulate_type writes any script whatever the layout."),
      screen: z
        .enum(DESKTOP_SCREEN_SIZES as unknown as [DesktopScreenSize, ...DesktopScreenSize[]])
        .optional()
        .describe("A desktop's screen size, such as 1920x1080 (default 1280x800), set before the capsule is handed over and kept across restarts and snapshots; capsulate_set_screen_size changes it later. Linux desktop images from 2.6.0; a Windows desktop takes 1024x768, 1280x800, 1280x1024, 1440x900, 1680x1050, 1920x1080 or 1920x1200."),
      wait: z.boolean().optional().describe("Wait until ACTIVE (default true)"),
    },
  },
  async (args) => {
    try {
      if (!args.template && !args.skill) throw new Error("Give template, or skill to launch a skill's environment.");
      const opts = {
        template: args.template,
        size: args.size ?? (args.skill ? undefined : DEFAULT_SIZE),
        skill: args.skill,
        skillVersion: args.skillVersion,
        region: args.region,
        bundle: args.bundle,
        snapshot: args.snapshot,
        env: args.env,
        egress: args.allow ? { allow: args.allow } : undefined,
        persistent: args.persistent || undefined,
        idleMinutes: args.idleMinutes,
        record: args.record,
        recordFps: args.recordFps,
        receipt: args.receipt,
        timezone: args.timezone,
        locale: args.locale,
        keyboard: args.keyboard,
        screen: args.screen,
      };
      const c = args.wait === false ? await cap.capsules.create(opts) : await cap.capsules.launch(opts);
      const out: Record<string, unknown> = { sessionId: c.id, status: c.status, template: c.data.templateId, size: c.data.size, region: c.data.region };
      if (c.data.egress) out.egress = c.data.egress;
      if (c.data.recorded) out.recorded = true;
      if (c.data.receipt) out.receipt = true;
      if (c.data.resultUrl) out.resultUrl = c.data.resultUrl;
      if (c.data.persistent) {
        out.persistent = true;
        out.idleMinutes = c.data.idleMinutes ?? 15;
      }
      const sk = c.data.skill;
      if (sk) {
        out.skill = { name: sk.name, version: sk.version, setup: sk.setup };
        if (sk.setupResult) {
          out.setup = sk.setupResult.ok
            ? "ran"
            : `failed: ${sk.setupResult.error ?? "no answer"}. The capsule is running: look at the screen and finish the setup yourself.`;
        }
      }
      return ok(out);
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_list",
  { title: "List capsules", description: "List the team's active capsules.", inputSchema: {} },
  async () => {
    try {
      const list = await cap.capsules.list();
      return ok(list.map((c: any) => ({ sessionId: c.sessionId, status: c.status, template: c.templateId, size: c.size })));
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_get",
  {
    title: "Get a capsule",
    description: "Fetch a capsule's details by id: status, template, size, region, connection address and ports, times. Never its SSH key or desktop password.",
    inputSchema: { sessionId: z.string() },
  },
  async (args) => {
    try {
      const c = await cap.capsules.get(args.sessionId);
      return ok({ ...c.data, login: LOGIN_NOTE });
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_result",
  {
    title: "Get a run's result",
    description:
      "The result of a run on a capsule: each step with its check (every run_actions step's expect, and the check steps of skill runs), the verdict (passed, failed or none), its totals (how long it ran, how many actions, how many times a person took the screen; the whole run, past the 2,000 steps the trace keeps), its recordings and its skill runs, plus resultUrl, the page a person opens to see it. Works while the capsule runs and after it was destroyed, as long as its recordings are kept. Use it to report what you did and whether it held.",
    inputSchema: { sessionId: z.string() },
  },
  async (args) => {
    try {
      const r = await cap.capsules.result(args.sessionId);
      return ok({
        sessionId: r.sessionId,
        resultUrl: r.resultUrl,
        active: r.active,
        status: r.status,
        checks: r.checks,
        ...(r.totals ? { totals: r.totals } : {}),
        recorded: r.recorded,
        steps: r.steps.length,
        stepsFrom: r.stepsFrom,
        failedChecks: r.steps
          .filter((e) => e.action === "capsule_actions")
          .flatMap((e) => ((e.detail?.steps as Array<{ i: number; do: string; check?: { do: string; ok: boolean } }>) ?? []))
          .filter((s) => s.check && !s.check.ok)
          .map((s) => ({ step: s.i, do: s.do, check: s.check!.do })),
        recordings: r.recordings.map((x) => ({ id: x.id, kind: x.kind, bytes: x.bytes, expiresAt: x.expiresAt })),
        runs: (r.runs ?? []).map((x) => ({ runId: x.runId, status: x.status })),
        ...(r.changes ? { changes: r.changes.counts } : r.receipt ? { changes: "live: call capsulate_changes" } : {}),
        ...(r.undo ? { undo: r.undo } : {}),
      });
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_changes",
  {
    title: "What a run changed",
    description:
      "The receipt of a run: the files, settings and packages that changed on the computer since it began, read from inside it (/etc, the home folders, /opt, /srv, /usr/local, /var/www, and apt, Python and global npm packages). A folder of many changes (node_modules, a git repository, a browser profile) is one line with its number of files. Needs a launch with a receipt (receipt: true, or the server's default for desktops). Works while the capsule runs and after it ended. Use it to check and report what you changed before you hand the work back.",
    inputSchema: { sessionId: z.string() },
  },
  async (args) => {
    try {
      return ok(await cap.capsules.changes(args.sessionId));
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_undo",
  {
    title: "Undo a run",
    description:
      "Put the computer back as it was before the run: a fresh capsule from the same starting point (template or snapshot) with the same settings replaces this one, which is destroyed with its recording and receipt kept. Returns the fresh capsule's sessionId: use it from here on. It cannot take back what the run did outside the computer (messages sent, forms submitted). Not for persistent computers or capsules with volumes. Ask the person before you undo their work.",
    inputSchema: { sessionId: z.string() },
  },
  async (args) => {
    try {
      const c = await cap.capsules.undo(args.sessionId);
      return ok({ undone: args.sessionId, sessionId: c.id, status: c.status, resultUrl: c.data.resultUrl, login: LOGIN_NOTE });
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_destroy",
  {
    title: "Destroy a capsule",
    description: "Terminate a capsule and release its resources.",
    inputSchema: { sessionId: z.string() },
  },
  async (args) => {
    try {
      await cap.capsules.destroy(args.sessionId);
      return ok(`Destroyed ${args.sessionId}`);
    } catch (e) {
      return err(e);
    }
  },
);

// ---- interaction ----

// BUG-127: what an agent needs to know about an exec's timeout, and an answer that says when the command outlived it
// (exit code -1 alone read like a failed command). BUG-131: past 90 s a Linux command runs as a background job that
// this call still waits for, since one call through api.capsulate.dev ends after about 2 minutes.
const EXEC_TIMEOUT_HELP =
  "Seconds the command may run: default 30, at most 600. Past 90 a Linux command runs as a background job in the capsule and this call still waits for it and returns its output. Past timeoutSec the answer has timedOut true and the command keeps running in the capsule; with a timeout over 90 the answer also has the output so far and outputDir, the folder where the rest goes (out and err). A Windows PowerShell command takes one call, which ends after about 2 minutes: start longer Windows work with Start-Process and read its output file later.";

function execAnswer(r: { stdout: string; stderr: string; exitCode: number; timedOut?: boolean; outputDir?: unknown }) {
  return {
    stdout: r.stdout,
    stderr: r.stderr,
    exitCode: r.exitCode,
    ...(r.timedOut ? { timedOut: true } : {}),
    ...(r.timedOut && typeof r.outputDir === "string" ? { outputDir: r.outputDir } : {}),
  };
}

server.registerTool(
  "capsulate_exec",
  {
    title: "Run a command",
    description:
      "Execute a command inside a capsule and return stdout, stderr, and the exit code. Provide the command as an argv array, e.g. ['ls','-la','/workspace']. Commands first: files, installs, settings, scripts and data are one call here, a fraction of a second, where the screen takes many steps. On a Linux desktop capsule it runs as the desktop user 'capsulate' (home folder, DISPLAY :1, so apps open on the shared screen); prefix 'sudo' for root. On Windows pass ['powershell.exe', '-Command', '<script>']: it runs in the desktop session's PowerShell, about 0.3 s. It works while a person holds the screen.",
    inputSchema: {
      sessionId: z.string(),
      command: z.array(z.string()).describe("Command as an argv array"),
      cwd: z.string().optional(),
      timeoutSec: z.number().optional().describe(EXEC_TIMEOUT_HELP),
    },
  },
  async (args) => {
    try {
      const r = await cap.capsules.exec(args.sessionId, args.command, {
        cwd: args.cwd,
        timeoutSec: args.timeoutSec,
      });
      return ok(execAnswer(r));
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_run_code",
  {
    title: "Run code",
    description:
      "Run a snippet of code inside a capsule: python, node or bash on Linux, powershell on Windows (about 0.3 s). Returns stdout/stderr/exit. Faster than doing the same on the screen.",
    inputSchema: {
      sessionId: z.string(),
      code: z.string(),
      lang: z.enum(["python", "node", "bash", "powershell"]).optional(),
      timeoutSec: z.number().optional().describe(EXEC_TIMEOUT_HELP),
    },
  },
  async (args) => {
    try {
      const r = await cap.capsules.run(args.sessionId, args.code, {
        lang: args.lang ?? "bash",
        timeoutSec: args.timeoutSec,
      });
      return ok(execAnswer(r));
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_write_file",
  {
    title: "Write a file",
    description:
      "Write a UTF-8 text file inside a capsule (the folder is created). One call, far faster than typing it into an editor on the screen; open it afterwards with capsulate_open if the person should see it.",
    inputSchema: { sessionId: z.string(), path: z.string(), content: z.string() },
  },
  async (args) => {
    try {
      const r = await cap.capsules.writeFile(args.sessionId, args.path, args.content);
      return ok({ path: args.path, bytesWritten: r.bytesWritten });
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_read_file",
  {
    title: "Read a file",
    description: "Read a UTF-8 text file from inside a capsule. One call, no screen needed.",
    inputSchema: { sessionId: z.string(), path: z.string() },
  },
  async (args) => {
    try {
      const text = await cap.capsules.readFileText(args.sessionId, args.path);
      return ok(text);
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_set_env",
  {
    title: "Set environment variables",
    description: "Set environment variables inside a running capsule.",
    inputSchema: { sessionId: z.string(), vars: z.record(z.string()), secret: z.boolean().optional() },
  },
  async (args) => {
    try {
      await cap.capsules.setEnv(args.sessionId, args.vars, args.secret);
      return ok(`Set ${Object.keys(args.vars).length} variable(s)`);
    } catch (e) {
      return err(e);
    }
  },
);

// ---- computer-use (desktop capsules) ----

server.registerTool(
  "capsulate_screenshot",
  {
    title: "Take a screenshot",
    description:
      "Capture a screenshot of a desktop capsule. Returns the image so you can see the screen. For a smaller, faster image ask for format 'jpeg', a scale such as 0.5, or only a region (x, y, w, h) of the screen; the text after the image says how its points map back to screen pixels, which click and the other tools take.",
    inputSchema: {
      sessionId: z.string(),
      format: z.enum(["png", "jpeg"]).optional().describe("png (default) or jpeg (smaller)"),
      quality: z.number().optional().describe("JPEG quality, 1 to 100 (default 75)"),
      scale: z.number().optional().describe("Shrink the image to this fraction of the screen, 0.1 to 1"),
      x: z.number().optional().describe("Region: left edge, in screen pixels"),
      y: z.number().optional().describe("Region: top edge"),
      w: z.number().optional().describe("Region: width"),
      h: z.number().optional().describe("Region: height"),
    },
  },
  async (args) => {
    try {
      const s = await cap.capsules.screenshot(args.sessionId, {
        format: args.format,
        quality: args.quality,
        scale: args.scale,
        x: args.x,
        y: args.y,
        w: args.w,
        h: args.h,
      });
      return {
        content: [
          { type: "image" as const, data: s.imageB64 ?? "", mimeType: s.format === "jpeg" ? "image/jpeg" : "image/png" },
          { type: "text" as const, text: shotNote(s) },
        ],
      };
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_click",
  {
    title: "Click",
    description:
      "Click at pixel (x, y) in a desktop capsule. Pass screenshot:true to see the screen after the click.",
    inputSchema: {
      sessionId: z.string(),
      x: z.number(),
      y: z.number(),
      button: z.enum(["left", "right", "middle"]).optional(),
      count: z.number().optional(),
      ...shotSchema,
    },
  },
  async (args) => {
    try {
      const r = await cap.capsules.click(args.sessionId, args.x, args.y, {
        button: args.button,
        count: args.count,
        screenshot: args.screenshot,
        screenshotDelayMs: args.screenshotDelayMs,
      });
      return withShot(r, `clicked at (${args.x}, ${args.y})`);
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_type",
  {
    title: "Type text",
    description: "Type text into the focused field of a desktop capsule.",
    inputSchema: { sessionId: z.string(), text: z.string(), ...shotSchema },
  },
  async (args) => {
    try {
      const r = await cap.capsules.type(args.sessionId, args.text, {
        screenshot: args.screenshot,
        screenshotDelayMs: args.screenshotDelayMs,
      });
      return withShot(r, `typed ${args.text.length} characters`);
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  "capsulate_key",
  {
    title: "Press keys",
    description:
      "Press keys in a desktop capsule, in order. Each entry is one key or a '+'-joined chord (xdotool names): ['ctrl+c'] copies, ['ctrl+l', 'Return'] focuses then submits, ['alt+F4'] closes a window. A bare modifier followed by a key is joined into a chord, so ['ctrl','v'] also pastes. holdMs holds each key or chord down that long before releasing it (a game's movement key, a key that repeats while held; Linux and Windows desktops).",
    inputSchema: {
      sessionId: z.string(),
      keys: z.array(z.string()).describe("Keys or chords, e.g. ['ctrl+s'] or ['Escape']"),
      holdMs: z.number().int().min(0).max(10000).optional().describe("Hold each key this long, in ms"),
      ...shotSchema,
    },
  },
  async (args) => {
    try {
      const r = await cap.capsules.key(args.sessionId, args.keys, {
        ...(args.holdMs ? { holdMs: args.holdMs } : {}),
        screenshot: args.screenshot,
        screenshotDelayMs: args.screenshotDelayMs,
      });
      const held = args.holdMs ? ` (each held ${args.holdMs} ms)` : "";
      return withShot(r, `pressed ${args.keys.join(", then ")}${held}`);
    } catch (e) {
      return err(e);
    }
  },
);

// ---- snapshots ----

server.registerTool(
  "capsulate_snapshot",
  {
    title: "Snapshot a capsule",
    description: "Capture a snapshot of a capsule's current state (restorable later).",
    inputSchema: { sessionId: z.string(), name: z.string().optional() },
  },
  async (args) => {
    try {
      const s = await cap.capsules.snapshots.create(args.sessionId, args.name);
      return ok({ snapshotId: s.id, bytes: s.bytes });
    } catch (e) {
      return err(e);
    }
  },
);

// ---- catalog (so the model can discover what to launch) ----

server.registerTool(
  "capsulate_catalog",
  {
    title: "List templates & bundles",
    description: "List the operating systems / base templates and marketplace bundles you can launch.",
    inputSchema: {},
  },
  async () => {
    try {
      const [catalog, bundles] = await Promise.all([
        cap.catalog.list().catch(() => []),
        cap.bundles.list().catch(() => []),
      ]);
      return ok({
        operatingSystems: (catalog as any[]).map((a) => a.id),
        bundles: (bundles as any[]).map((b) => ({ id: b.id, name: b.displayName, availability: b.availability })),
      });
    } catch (e) {
      return err(e);
    }
  },
);

// ---- live computer use (Phase LCU): deep verbs, console links, control, handoff, narration ----
registerLiveTools({ server, cap, ok, err, withShot });

// ---- the browser fast path (LCU M2): the agent's own Chrome over the DevTools Protocol ----
registerBrowserTools({ server, cap, ok, err, withShot });

// ---- several steps in one call (LCU M2.4): run_actions ----
registerActionTools({ server, cap, ok, err, withShot });

// ---- the phone of an Android capsule (FEAT-44) ----
registerPhoneTools({ server, cap, ok, err });

// ---- skills (Phase SK): what was learned before, and what the model learned ----
registerSkillTools({ server, cap, ok, err, withShot });
registerRunTools({ server, cap, ok, err, withShot });
registerInboxTool({ server, cap, ok, err, withShot });
registerLessonTool({ server, cap, ok, err, withShot });

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("[capsulate-mcp] ready (stdio)\n");
}

main().catch((e) => {
  process.stderr.write(`[capsulate-mcp] fatal: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
