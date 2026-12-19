// Capsules — the core resource. Launch, list, inspect, and drive isolated sandboxes.
// Every interaction method exists both here (capsules.exec(id, …)) and on the
// Capsule handle (capsule.exec(…)); they share one implementation (interaction.ts).

import { Browser } from "../browser.js";
import { Phone } from "../phone.js";
import { runActions, type RunActionsOptions, type RunActionsResult, type RunStep } from "../actions.js";
import { postLaunch } from "../launch.js";
import type { ClientContext } from "../internal.js";
import * as I from "../interaction.js";
import { Capsule } from "../capsule.js";
import { CapsulateError } from "../errors.js";
import { Recordings } from "./recordings.js";
import { Snapshots } from "./snapshots.js";
import type {
  Capsule as CapsuleData,
  CreateCapsuleOptions,
  ExecResult,
  ExecOptions,
  FileReadResult,
  FileWriteResult,
  EnvSetResult,
  ScreenshotResult,
  InputResult,
  ScreenshotAfterOptions,
  MouseButton,
  StrokeOptions,
  PenOptions,
  PenResult,
  KeyOptions,
  TouchOptions,
  TouchResult,
  AudioCaptureOptions,
  AudioCaptureResult,
  PlayToMicOptions,
  PlayToMicResult,
  Care,
  UITreeResult,
  UITreeScope,
  ElementSelector,
  FindElementResult,
  WaitElementResult,
  ClipboardResult,
  WindowListResult,
  OCRResult,
  PixelResult,
  MenusResult,
  ScreenshotOptions,
  ElementAction,
  ElementActionOptions,
  ElementActionResult,
  WindowAction,
  WindowActionResult,
  OpenKind,
  OpenResult,
  WaitCondition,
  WaitForOptions,
  WaitForResult,
  ScreenInfoResult,
  DesktopScreenSize,
  ScreenSizeResult,
  TraceResult,
  RunResult,
  Snapshot,
  ControlStatus,
  ControlWaitResult,
  HandbackResult,
  HandoffOptions,
  AskStatus,
  AskOptions,
  ConsoleLink,
  Pace,
  RunChanges,
} from "../types.js";

const enc = encodeURIComponent;

export class Capsules {
  readonly recordings: Recordings;
  readonly snapshots: Snapshots;

  constructor(private readonly ctx: ClientContext) {
    this.recordings = new Recordings(ctx.http);
    this.snapshots = new Snapshots(ctx.http);
  }

  /**
   * Launch a new capsule. Returns a Capsule handle. The launch carries an Idempotency-Key, so create() asks again
   * while the capsule is still being created (the API answers 202 "CREATING") or when the network or a gateway
   * drops the request, and always gets the one capsule this call launched.
   */
  async create(opts: CreateCapsuleOptions): Promise<Capsule> {
    // FEAT-14: the API ignores idleMinutes on a capsule that is not persistent, so asking for one without the other
    // is a mistake to say out loud, before anything is launched.
    if (opts.idleMinutes !== undefined && !opts.persistent) {
      throw new CapsulateError("idleMinutes applies only to a persistent computer: pass persistent: true as well", {
        status: 0,
        request: { method: "POST", path: "/sessions" },
      });
    }
    const teamId = this.ctx.launchTeamId ? await this.ctx.launchTeamId(opts.teamId) : await this.ctx.resolveTeamId(opts.teamId);
    const body: Record<string, unknown> = teamId ? { teamId } : {};
    if (opts.template) body.templateId = opts.template;
    if (opts.size) body.size = opts.size;
    if (opts.skill) body.skill = opts.skill;
    if (opts.skillVersion) body.skillVersion = opts.skillVersion;
    if (opts.region) body.region = opts.region;
    if (opts.bundle) body.bundleId = opts.bundle;
    if (opts.snapshot) body.snapshotId = opts.snapshot;
    if (opts.volumes?.length) body.volumeIds = opts.volumes;
    if (opts.env) body.env = opts.env;
    if (opts.onStart) body.onStart = opts.onStart;
    if (opts.onDestroy) body.onDestroy = opts.onDestroy;
    // false is the off switch for the server's recording default (FEAT-43), so it is sent too; left out, the default applies.
    if (opts.record !== undefined) body.record = !!opts.record;
    if (opts.recordFps !== undefined) body.recordFps = opts.recordFps;
    // The same for the receipt (FEAT-85): false takes none where the server would take one.
    if (opts.receipt !== undefined) body.receipt = !!opts.receipt;
    // FEAT-87: the computer's language.
    if (opts.timezone) body.timezone = opts.timezone;
    if (opts.locale) body.locale = opts.locale;
    if (opts.keyboard) body.keyboard = opts.keyboard;
    // FEAT-111: a Linux desktop's screen size, set before the launch answers.
    if (opts.screen !== undefined) body.screen = I.desktopScreen(opts.screen, "/sessions");
    if (opts.ephemeralPublicKey) body.ephemeralPublicKey = opts.ephemeralPublicKey;
    // An empty list is a policy too (no network), so only a missing one is left out.
    if (opts.egress) body.egress = { allow: [...(opts.egress.allow ?? [])] };
    if (opts.persistent) body.persistent = true;
    if (opts.idleMinutes !== undefined) body.idleMinutes = opts.idleMinutes;
    if (opts.waitFor) body.waitFor = opts.waitFor;
    const data = await postLaunch(this.ctx.http, body, { idempotencyKey: opts.idempotencyKey, createTimeoutMs: opts.createTimeoutMs });
    return new Capsule(this.ctx, data);
  }

  /** Launch a capsule and wait until it is ACTIVE. */
  async launch(
    opts: CreateCapsuleOptions,
    wait: { timeoutMs?: number; intervalMs?: number } = {},
  ): Promise<Capsule> {
    const c = await this.create(opts);
    if (c.status === "ACTIVE") return c;
    return c.waitUntilActive(wait);
  }

  /** List active capsules for a team. */
  async list(teamId?: string): Promise<CapsuleData[]> {
    const tid = await this.ctx.resolveTeamId(teamId);
    // The API answers `null` (not `[]`) when the team has none.
    return (await this.ctx.http.get<CapsuleData[] | null>(`/teams/${enc(tid)}/sessions/active`)) ?? [];
  }

  /** List a team's capsule history (destroyed capsules included). */
  async history(teamId?: string): Promise<CapsuleData[]> {
    const tid = await this.ctx.resolveTeamId(teamId);
    return (await this.ctx.http.get<CapsuleData[] | null>(`/teams/${enc(tid)}/sessions/history`)) ?? [];
  }

  /** Fetch a single capsule as a handle. */
  async get(sessionId: string): Promise<Capsule> {
    const data = await this.ctx.http.get<CapsuleData>(`/sessions/${enc(sessionId)}`);
    return new Capsule(this.ctx, data);
  }

  destroy(sessionId: string): Promise<void> {
    return this.ctx.http.delete<void>(`/sessions/${enc(sessionId)}`);
  }
  suspend(sessionId: string): Promise<unknown> {
    return this.ctx.http.post(`/sessions/${enc(sessionId)}/suspend`);
  }
  resume(sessionId: string): Promise<unknown> {
    return this.ctx.http.post(`/sessions/${enc(sessionId)}/resume`);
  }

  // ---- interaction by id (parity with the Capsule handle) ----
  exec(sessionId: string, cmd: string[], opts?: ExecOptions): Promise<ExecResult> {
    return I.exec(this.ctx.http, sessionId, cmd, opts);
  }
  run(
    sessionId: string,
    code: string,
    opts?: { lang?: "python" | "node" | "bash" | "sh" | "powershell"; timeoutSec?: number; cwd?: string },
  ): Promise<ExecResult> {
    return I.run(this.ctx.http, sessionId, code, opts);
  }
  readFile(sessionId: string, path: string, maxBytes?: number): Promise<FileReadResult> {
    return I.readFile(this.ctx.http, sessionId, path, maxBytes);
  }
  readFileText(sessionId: string, path: string): Promise<string> {
    return I.readFileText(this.ctx.http, sessionId, path);
  }
  writeFile(
    sessionId: string,
    path: string,
    content: string | Uint8Array,
    opts?: { mode?: string; alreadyBase64?: boolean },
  ): Promise<FileWriteResult> {
    return I.writeFile(this.ctx.http, sessionId, path, content, opts);
  }
  setEnv(sessionId: string, vars: Record<string, string>, secret?: boolean): Promise<EnvSetResult> {
    return I.setEnv(this.ctx.http, sessionId, vars, secret);
  }
  /** The browser fast path of a desktop capsule: the agent's own Chrome, driven at page speed (LCU M2). */
  browser(sessionId: string): Browser {
    return new Browser(this.ctx.http, sessionId);
  }

  /** The phone of an Android capsule: the computer-use verbs with surface "android" (FEAT-44). */
  phone(sessionId: string): Phone {
    return new Phone(this.ctx.http, sessionId);
  }
  /** Several steps in one call, stopping at the first that fails (LCU M2.4). */
  runActions(sessionId: string, steps: RunStep[], opts?: RunActionsOptions): Promise<RunActionsResult> {
    return runActions(this.ctx.http, sessionId, steps, opts);
  }

  screenshot(sessionId: string, opts?: ScreenshotOptions): Promise<ScreenshotResult> {
    return I.screenshot(this.ctx.http, sessionId, opts);
  }
  click(
    sessionId: string,
    x: number,
    y: number,
    opts?: { button?: MouseButton; count?: number } & ScreenshotAfterOptions,
  ): Promise<InputResult> {
    return I.click(this.ctx.http, sessionId, x, y, opts);
  }
  move(sessionId: string, x: number, y: number, opts?: ScreenshotAfterOptions): Promise<InputResult> {
    return I.move(this.ctx.http, sessionId, x, y, opts);
  }
  scroll(
    sessionId: string,
    x: number,
    y: number,
    dx: number,
    dy: number,
    opts?: ScreenshotAfterOptions,
  ): Promise<InputResult> {
    return I.scroll(this.ctx.http, sessionId, x, y, dx, dy, opts);
  }
  /** Drag along a path of [x, y] points (decision 55): curves, circles, any shape; see StrokeOptions. */
  stroke(sessionId: string, points: Array<[number, number]>, opts?: StrokeOptions): Promise<InputResult> {
    return I.stroke(this.ctx.http, sessionId, points, opts);
  }
  drag(
    sessionId: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    button?: MouseButton,
    opts?: ScreenshotAfterOptions,
  ): Promise<InputResult> {
    return I.drag(this.ctx.http, sessionId, x1, y1, x2, y2, button, opts);
  }
  /** A pen stroke with pressure, tilt, hover, the eraser and barrel buttons (FEAT-76); see PenOptions. */
  pen(sessionId: string, opts: PenOptions): Promise<PenResult> {
    return I.pen(this.ctx.http, sessionId, opts);
  }
  type(sessionId: string, text: string, opts?: ScreenshotAfterOptions): Promise<InputResult> {
    return I.typeText(this.ctx.http, sessionId, text, opts);
  }
  /** Press keys or chords; `holdMs` holds each one down that long (FEAT-90, Linux and Windows desktops). */
  key(sessionId: string, keys: string[], opts?: KeyOptions): Promise<InputResult> {
    return I.sendKeys(this.ctx.http, sessionId, keys, opts);
  }
  /** A touch: tap, double tap, long press, swipe, pinch or rotate, or the fingers themselves (FEAT-90); see TouchOptions. */
  touch(sessionId: string, opts: TouchOptions): Promise<TouchResult> {
    return I.touch(this.ctx.http, sessionId, opts);
  }
  /** Record what the capsule's speaker plays next, or played last (FEAT-88): a WAV and its loudness. */
  captureAudio(sessionId: string, opts: AudioCaptureOptions): Promise<AudioCaptureResult> {
    return I.captureAudio(this.ctx.http, sessionId, opts);
  }
  /** Play a sound file (bytes or base64) into the capsule's microphone (FEAT-88). */
  playToMic(sessionId: string, audio: Uint8Array | ArrayBuffer | string, opts?: PlayToMicOptions): Promise<PlayToMicResult> {
    return I.playToMic(this.ctx.http, sessionId, audio, opts);
  }

  // ── deep computer-use (Phase CU) ──
  uiTree(
    sessionId: string,
    opts?: { maxDepth?: number; window?: string; interesting?: boolean; scope?: UITreeScope },
  ): Promise<UITreeResult> {
    return I.uiTree(this.ctx.http, sessionId, opts);
  }
  findElement(
    sessionId: string,
    selector: ElementSelector,
    opts?: { limit?: number; window?: string },
  ): Promise<FindElementResult> {
    return I.findElement(this.ctx.http, sessionId, selector, opts);
  }
  waitElement(
    sessionId: string,
    selector: ElementSelector,
    opts?: { timeoutMs?: number; window?: string },
  ): Promise<WaitElementResult> {
    return I.waitElement(this.ctx.http, sessionId, selector, opts);
  }
  clipboardGet(sessionId: string): Promise<ClipboardResult> {
    return I.clipboardGet(this.ctx.http, sessionId);
  }
  clipboardSet(sessionId: string, text: string): Promise<InputResult> {
    return I.clipboardSet(this.ctx.http, sessionId, text);
  }
  windowList(sessionId: string): Promise<WindowListResult> {
    return I.windowList(this.ctx.http, sessionId);
  }
  windowFocus(sessionId: string, target: { id?: string; title?: string }): Promise<InputResult> {
    return I.windowFocus(this.ctx.http, sessionId, target);
  }
  ocr(
    sessionId: string,
    region?: { x?: number; y?: number; w?: number; h?: number },
  ): Promise<OCRResult> {
    return I.ocr(this.ctx.http, sessionId, region);
  }
  /** A pixel's colour (Phase SK). */
  pixel(sessionId: string, x: number, y: number): Promise<PixelResult> {
    return I.pixel(this.ctx.http, sessionId, x, y);
  }
  /** Every menu of the focused window (or the one whose title contains `window`), read by opening each (Phase SK). */
  menus(sessionId: string, window?: string): Promise<MenusResult> {
    return I.menus(this.ctx.http, sessionId, window);
  }

  // ---- the complete toolset (LCU M2.6) ----
  elementAction(
    sessionId: string,
    action: ElementAction,
    selector: ElementSelector,
    opts?: ElementActionOptions,
  ): Promise<ElementActionResult> {
    return I.elementAction(this.ctx.http, sessionId, action, selector, opts);
  }
  windowAction(
    sessionId: string,
    action: WindowAction,
    target: { id?: string; title?: string },
    opts?: { x?: number; y?: number; w?: number; h?: number },
  ): Promise<WindowActionResult> {
    return I.windowAction(this.ctx.http, sessionId, action, target, opts);
  }
  open(sessionId: string, target: string, opts?: { kind?: OpenKind; waitMs?: number }): Promise<OpenResult> {
    return I.open(this.ctx.http, sessionId, target, opts);
  }
  waitFor(sessionId: string, condition: WaitCondition, opts?: WaitForOptions): Promise<WaitForResult> {
    return I.waitFor(this.ctx.http, sessionId, condition, opts);
  }
  screenInfo(sessionId: string): Promise<ScreenInfoResult> {
    return I.screenInfo(this.ctx.http, sessionId);
  }
  /** Change a Linux desktop's screen size live, `"1920x1080"` or `{ width, height }` (FEAT-111). */
  setScreenSize(sessionId: string, size: DesktopScreenSize | { width: number; height: number }): Promise<ScreenSizeResult> {
    return I.setScreenSize(this.ctx.http, sessionId, size);
  }
  trace(sessionId: string): Promise<TraceResult> {
    return I.getTrace(this.ctx.http, sessionId);
  }
  /** The run's result: each step with its check, the verdict and the recording (works after the capsule ended). */
  result(sessionId: string): Promise<RunResult> {
    return I.getResult(this.ctx.http, sessionId);
  }
  /**
   * What the run changed on the computer: files, settings and packages since it began (a launch with `receipt`).
   * Live while the capsule runs; the receipt kept when it ended afterwards.
   */
  changes(sessionId: string): Promise<RunChanges> {
    return I.getChanges(this.ctx.http, sessionId);
  }
  /**
   * Undo a run: a fresh capsule from the same starting point (template or snapshot) and settings replaces this one,
   * which is destroyed in the background with its recording and receipt kept. Returns the fresh capsule's handle; use
   * it from here on. It cannot take back what the run did outside the computer. Not for persistent computers or
   * capsules with volumes.
   */
  async undo(sessionId: string, opts: { idempotencyKey?: string; createTimeoutMs?: number } = {}): Promise<Capsule> {
    const r = await I.undoRun(this.ctx.http, sessionId, opts);
    return new Capsule(this.ctx, { ...r.capsule, sessionId: r.sessionId, resultUrl: r.resultUrl });
  }

  // ── live computer use (Phase LCU): the shared screen, handoff, narration, console links ──

  /** Who is driving the capsule's shared screen: free, agent (the AI) or human. */
  control(sessionId: string): Promise<ControlStatus> {
    return I.getControl(this.ctx.http, sessionId);
  }
  /** Take the screen (as the AI by default with an API key; `as: "person"` to hold it for a person). */
  takeControl(sessionId: string, opts?: { as?: "agent" | "person"; note?: string }): Promise<ControlStatus> {
    return I.takeControl(this.ctx.http, sessionId, opts);
  }
  /** Let go of the screen. The AI can never release a person's hold. */
  releaseControl(sessionId: string, opts?: { as?: "agent" | "person"; note?: string }): Promise<ControlStatus> {
    return I.releaseControl(this.ctx.http, sessionId, opts);
  }
  /** How the AI's input plays on the screen: "natural" or "presentation" while a person watches (LCU M2.7). */
  setPace(sessionId: string, pace: Pace): Promise<ControlStatus> {
    return I.setPace(this.ctx.http, sessionId, pace);
  }
  /** Visible mode (Phase HYB): on, do every step on the screen (the person wants to watch); off, commands first. */
  setVisible(sessionId: string, visible: boolean): Promise<ControlStatus> {
    return I.setVisible(this.ctx.http, sessionId, visible);
  }
  /** How carefully the AI checks its work (decision 55): quick, balanced (the default) or careful. */
  setCare(sessionId: string, care: Care): Promise<ControlStatus> {
    return I.setCare(this.ctx.http, sessionId, care);
  }
  /**
   * Hand the screen to a person with a note, and by default wait (up to `timeoutMs`, 10 min) until they
   * hand it back. Their note comes back in `note`. The capsule's owner is mailed the note and a one-tap link to the
   * screen (`notify: false` skips it); `onHandoff` gets the link before the wait.
   */
  handoff(sessionId: string, note: string, opts: HandoffOptions = {}): Promise<HandbackResult> {
    return I.handoffAndWait(this.ctx.http, sessionId, note, opts);
  }
  /** Wait until a person hands the screen back (no-op when nobody holds it). */
  waitForHandback(sessionId: string, opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<HandbackResult> {
    return I.waitForHandback(this.ctx.http, sessionId, opts);
  }
  /**
   * Ask the capsule's person a question with two to six fixed answers (FEAT-91) and by default wait for the tap. The
   * owner is mailed a one-tap answer link that works on a phone; `onAsk` gets it before the wait.
   */
  ask(sessionId: string, question: string, options: string[], opts: AskOptions = {}): Promise<AskStatus> {
    return I.askAndWait(this.ctx.http, sessionId, question, options, opts);
  }
  getAsk(sessionId: string, askId: string): Promise<AskStatus> {
    return I.getAsk(this.ctx.http, sessionId, askId);
  }
  waitForAnswer(sessionId: string, askId: string, opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<AskStatus> {
    return I.waitForAnswer(this.ctx.http, sessionId, askId, opts);
  }
  /** Answer an ask as the owner (one of its options). */
  answerAsk(sessionId: string, askId: string, answer: string): Promise<AskStatus> {
    return I.answerAsk(this.ctx.http, sessionId, askId, answer);
  }
  cancelAsk(sessionId: string, askId: string): Promise<AskStatus> {
    return I.cancelAsk(this.ctx.http, sessionId, askId);
  }
  /** One long-poll (max 25 s) for the next control change. */
  waitControl(sessionId: string, opts?: { version?: number; timeoutSec?: number; signal?: AbortSignal }): Promise<ControlWaitResult> {
    return I.waitControl(this.ctx.http, sessionId, opts);
  }
  /** Show one line of narration on every live console of the capsule. */
  say(sessionId: string, text: string): Promise<void> {
    return I.say(this.ctx.http, sessionId, text);
  }
  /** Mint a console link: a signed, expiring URL that opens the live console without a login. */
  consoleLink(sessionId: string, opts?: { mode?: "view" | "control"; ttlSec?: number }): Promise<ConsoleLink> {
    return I.consoleLink(this.ctx.http, sessionId, opts);
  }
  /** End every console link of the capsule. */
  revokeConsoleLinks(sessionId: string): Promise<void> {
    return I.revokeConsoleLinks(this.ctx.http, sessionId);
  }

  // ── checkpoint / rollback by id (Phase CU.3 parity with the Capsule handle) ──
  //
  // Same HTTP paths as Capsule.checkpoint/listCheckpoints/rollback: a checkpoint IS a
  // snapshot (POST /sessions/:id/snapshot), and rollback is a clone-from-snapshot launch
  // (POST /sessions with snapshotId) that by default destroys the current capsule.

  /** Capture a checkpoint (snapshot) of a capsule's current disk state. */
  checkpoint(sessionId: string, opts: { name?: string } = {}): Promise<Snapshot> {
    return this.snapshots.create(sessionId, opts.name);
  }

  /** List a capsule's checkpoints (snapshots). */
  listCheckpoints(sessionId: string): Promise<Snapshot[]> {
    return this.snapshots.list(sessionId);
  }

  /**
   * Roll a capsule back to a checkpoint: launches a fresh capsule cloned from the
   * snapshot (same template/size/team as the current one) and returns its handle. The
   * current capsule is destroyed unless `destroyCurrent: false`. The restored capsule has
   * a NEW session id.
   */
  async rollback(
    sessionId: string,
    checkpointId: string,
    opts: { size?: string; destroyCurrent?: boolean; idempotencyKey?: string; createTimeoutMs?: number } = {},
  ): Promise<Capsule> {
    const current = await this.get(sessionId);
    return current.rollback(checkpointId, opts);
  }
}
