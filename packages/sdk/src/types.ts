// Public wire types for the Capsulate SDK.
//
// These mirror the platform's authoritative Go contracts (packages/contracts/*.go,
// generated to TS at packages/contracts/gen/contracts.ts) and the BFF route shapes
// (services/bff/src/index.ts). They are hand-curated here so the SDK is a
// self-contained, publishable artifact with a stable public surface. Field names
// match the JSON sent on the wire exactly.

/** A capsule's lifecycle state. `color = state` in the dashboard (§9). */
export type CapsuleStatus =
  | "PENDING"
  | "PROVISIONING"
  | "ACTIVE"
  | "SUSPENDED"
  | "DESTROYING"
  | "DESTROYED"
  | "ERROR"
  | string;

/** Options for launching a capsule (POST /sessions). */
export interface CreateCapsuleOptions {
  /** Golden-image / bundle / template id to boot, e.g. "ubuntu-22.04-headless". Required unless `skill` names a
   *  skill whose environment says what to boot. */
  template?: string;
  /** Resource size, e.g. "1c2g". Required unless `skill` is given (the skill's size, else 2c4g). */
  size?: string;
  /**
   * Launch the capsule for a skill of the team (Phase SK, its name or skl_ id): what the launch leaves out comes
   * from the skill's environment (a saved template with the software set up, its size), and the skill's setup
   * procedure runs once the capsule is ACTIVE. How it went is in `capsule.data.skill`.
   */
  skill?: string;
  /** Launch from this version of the skill's environment (default the current version). */
  skillVersion?: number;
  /** Team that owns + pays for the capsule. Optional — resolved from the API key / first team when omitted. */
  teamId?: string;
  /** Region code from the template's availability (hel1 Helsinki, fsn1 Falkenstein) or an ISO-3166 alpha-2 country code (FI, DE). Omit it, or send auto, for automatic placement. An unknown region is a 400. */
  region?: string;
  /** Software bundle to launch from: a ready-made app set on top of the template. */
  bundle?: string;
  /** Saved-template / snapshot id to restore from (clone-from-snapshot launch). */
  snapshot?: string;
  /** Persistent volume ids to attach once ACTIVE. */
  volumes?: string[];
  /** Environment variables injected before onStart runs. */
  env?: Record<string, string>;
  /** Shell script run once the capsule is ACTIVE. */
  onStart?: string;
  /** Shell script run just before teardown. */
  onDestroy?: string;
  /**
   * Record the screen of a Linux desktop run, from launch to the end, onto its result page. Leave it out to follow
   * the server's default (`cap.recordings.policy()`); `false` turns recording off for this run. Headless and
   * Windows capsules are not recorded.
   */
  record?: boolean;
  /**
   * The recording's frame rate, 1 to 30 frames a second (8 when left out), also for recordings started later without
   * their own fps. 30 plays a pen stroke, a game or a scroll smoothly; a recording at 30 takes up to about four times
   * the CPU of one at 8 and, with fast motion, more space.
   */
  recordFps?: number;
  /**
   * Take a receipt of what the run changes on the computer (Linux capsules): `capsule.changes()` reads it, and the
   * result page shows it. Leave it out to follow the server's default (on for Linux desktop runs when
   * `cap.recordings.policy()` says `receipts`); `false` takes none.
   */
  receipt?: boolean;
  /**
   * The computer's time zone, as an IANA name (`"Asia/Tehran"`, `"Europe/Istanbul"`). Linux, Windows (as its
   * Windows time zone) and Android (the phone too); set before `onStart` runs.
   */
  timezone?: string;
  /**
   * The computer's language and formats, as a language and a country (`"fa_IR"`, `"tr_TR"`, `"ja_JP"`; `"fa-IR"`
   * works too; always UTF-8). Linux capsules: commands get it as `LANG`, and a desktop's session starts again in it.
   */
  locale?: string;
  /**
   * The desktop's keyboard layout as XKB names it (`"ir"`, `"tr"`, `"de(nodeadkeys)"`): what your own console and
   * the applications read keys as. Typing (`capsule.type()`) writes any script whatever the layout. Linux desktops.
   */
  keyboard?: string;
  /**
   * A desktop's screen size (FEAT-111): one of {@link DesktopScreenSize} (`"1920x1080"`) or `{ width, height }`; a
   * Windows desktop takes `WINDOWS_DESKTOP_SCREEN_SIZES`. Set before the launch answers and kept across restarts,
   * wakes and snapshots; `capsule.setScreenSize()` changes it later. Left out, 1280x800. Android capsules answer 400.
   */
  screen?: DesktopScreenSize | { width: number; height: number };
  /** Your own SSH public key (desktop/headless); a password/key is generated otherwise. */
  ephemeralPublicKey?: string;
  /**
   * Makes the launch safe to send again: the same key returns the same capsule instead of launching a second one.
   * create() picks a random key when you leave this out, and asks again with it while the capsule is still being
   * created (a Windows capsule that is cold-created takes minutes) or when the network or a gateway drops the
   * request. Pass your own to resume a launch across processes.
   */
  idempotencyKey?: string;
  /** How long create() keeps asking for a capsule that is still being created, in ms (default 15 minutes). */
  createTimeoutMs?: number;
  /**
   * Network allowlist: the capsule can open connections only to these destinations (`{ allow: [] }` takes it off
   * the internet). Leave it out for the default network. See {@link EgressPolicy}.
   */
  egress?: EgressPolicy;
  /**
   * Keep this computer (a persistent computer): no time limit; it goes to sleep after `idleMinutes` without use and
   * the next call to it (a command, a file, computer use, a console token or link, or `resume()`) wakes it with its
   * files, apps and sign-ins. Asleep, only its disk and memory are billed (`capsule.storage`). Linux only, and only for
   * a team whose plan includes persistent computers (support turns them on); otherwise the launch is refused with 403.
   */
  persistent?: boolean;
  /** With `persistent`, minutes without use before the computer sleeps: 5 to 1440 (default 15). A running command, a
   *  run, a lesson, a console or SSH connection, or a busy guest keeps it awake. */
  idleMinutes?: number;
  /**
   * When the launch answers. `"exec"` (the default for a plain headless launch): as soon as commands and files work,
   * while the SSH login and forward finish in the background (usually within a fraction of a second; the capsule
   * carries `ready` until they have). `"ssh"`: only once SSH works. Desktops, a launch with your own
   * `ephemeralPublicKey` and a launch with any other option above always answer once everything works. Calls that
   * need the login (console, links, port forwards, snapshots, volumes) wait for it by themselves.
   */
  waitFor?: "exec" | "ssh";
}

/**
 * How ready a capsule that answered before its SSH login is (`waitFor: "exec"`). Present only while it is still
 * finishing and when finishing failed; absent means everything works.
 */
export interface Readiness {
  /** Commands and files work. */
  exec: boolean;
  /** The SSH login and its forward work. */
  ssh: boolean;
  /** The console and console links work. */
  console: boolean;
  /** Why the login or the forward could not be set up (calls that need them answer 503). */
  error?: string;
}

/**
 * A capsule's network allowlist (egress). The capsule can open connections only to the listed IPv4 addresses
 * (`"203.0.113.7"`), CIDR ranges (`"203.0.113.0/24"`), domain names (`"pypi.org"`, that name only) and wildcards
 * (`"*.pythonhosted.org"`, every name below it), at most 64; everything else is dropped on the node, including
 * connections opened before the capsule was handed out. An empty list takes it off the internet.
 *
 * The capsule resolves names only through the node, and only the listed ones (others get REFUSED, so DNS carries no
 * data out). A listed name opens the addresses it resolves to for at least five minutes and as long as the answer's
 * TTL (at most an hour); connections opened meanwhile keep working. A list of addresses only resolves no names.
 * The console, computer use and the shared screen keep working. Private, tailnet, link-local and reserved ranges are
 * refused (no capsule can reach them), as are IPv6, ports and `*.com`-wide wildcards. A region that cannot enforce a
 * list refuses the launch with `unavailable`.
 */
export interface EgressPolicy {
  allow: string[];
}

/** The capsule object returned by create / get / list. */
export interface Capsule {
  sessionId: string;
  userId?: string;
  teamId?: string;
  status: CapsuleStatus;
  templateId?: string;
  size?: string;
  region?: string;
  ephemeralUsername?: string;
  /** The capsule's SSH private key: in the launch's answer only. An API key never reads it back, so a refresh keeps
   *  the one the launch gave. It opens a shell from anywhere while the capsule lives: keep it out of logs and agent
   *  context. */
  ephemeralSshKey?: string;
  /** The short-lived certificate of that key, when the platform signs one. Launch answer only, like the key. */
  ephemeralSshCert?: string;
  /** The desktop's password. Launch answer only, like the key. */
  ephemeralPassword?: string;
  connectionHost?: string;
  connectionPort?: number;
  connectionPortSsh?: number;
  privateIp?: string;
  workerId?: string;
  guacamoleUrl?: string;
  customPorts?: PortForward[];
  /** The console shows the live shared screen (the screen the AI drives): every Linux desktop, and a Windows
   *  desktop on its VM screen. Console links, control and the live overlay apply. */
  sharedScreen?: boolean;
  /** The skill the capsule was launched for, and how its setup went (Phase SK). */
  skill?: SkillLaunch;
  /** The capsule's network allowlist, when it was launched with one. */
  egress?: EgressPolicy;
  /** A persistent computer (see {@link CreateCapsuleOptions.persistent}). While it sleeps its status is
   *  `SUSPENDED`; any call to it wakes it. */
  persistent?: boolean;
  /** With `persistent`, minutes without use before it sleeps. */
  idleMinutes?: number;
  /** Present while an exec-ready launch is still finishing its SSH login, or when that failed. See {@link Readiness}. */
  ready?: Readiness;
  /** The run's result page: each step with its check, the recording and the verdict (`capsule.result()` reads it). */
  resultUrl?: string;
  /** The launch records the screen (see {@link CreateCapsuleOptions.record}). */
  recorded?: boolean;
  /** The launch takes a receipt of what the run changes (see {@link CreateCapsuleOptions.receipt}). */
  receipt?: boolean;
  createdAt?: string;
  expiresAt?: string;
  [key: string]: unknown;
}

export interface PortForward {
  name?: string;
  publicPort: number;
  privatePort: number;
}

/** Result of POST /sessions/:id/exec. */
export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs?: number;
  truncated?: boolean;
  /** The command was still running when its timeout passed: exitCode is -1 and the command goes on running in the
   *  capsule. With a timeout up to 90 s the output is not returned; past that, the output so far is, and the rest goes
   *  on into `outputDir`. */
  timedOut?: boolean;
  /** With `timedOut`, for a command with a timeout over 90 s: the folder in the capsule where its output goes on (`out`
   *  and `err`; removed after a day). */
  outputDir?: string;
  [key: string]: unknown;
}

export interface ExecOptions {
  stdin?: string;
  cwd?: string;
  /** Seconds the command may run: default 30, at most 600. Up to 90 it runs in one call, which the client waits for
   *  even past its `timeoutMs`. Past 90 a Linux command runs as a background job in the capsule that the client waits
   *  for in calls of at most a minute (one call through api.capsulate.dev ends after about 2 minutes), and the answer
   *  is the same. A Windows program (PowerShell, a .exe) always takes one call, so keep it under 2 minutes. */
  timeoutSec?: number;
}

export interface FileReadResult {
  path: string;
  contentB64: string;
  size?: number;
  truncated?: boolean;
  [key: string]: unknown;
}

export interface FileWriteResult {
  path: string;
  bytesWritten?: number;
  [key: string]: unknown;
}

export interface EnvSetResult {
  count?: number;
  [key: string]: unknown;
}

export interface ScreenshotResult {
  /** base64-encoded image, PNG unless asked for JPEG. */
  imageB64: string;
  width?: number;
  height?: number;
  format?: string;
  /** The scale applied (absent for 1) and the part of the screen captured (absent for all of it): a point in the
   *  image is at `region.x + x / scale` on the screen. */
  scale?: number;
  region?: { x: number; y: number; w: number; h: number };
  [key: string]: unknown;
}

/** LCU M2.6: fewer bytes travel faster. Without options a screenshot is the whole screen as PNG. */
export interface ScreenshotOptions {
  format?: "png" | "jpeg";
  /** JPEG quality, 1 to 100 (default 75). */
  quality?: number;
  /** Shrink to this fraction of the screen, 0.1 to 1. */
  scale?: number;
  /** Capture this region of the screen (w and h greater than 0). */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface InputResult {
  ok?: boolean;
  /** Present only when the action was called with `screenshot: true` — the frame after the action. */
  screenshot?: ScreenshotResult;
  [key: string]: unknown;
}

/**
 * Shared opts for the input verbs (click/type/key/move/scroll/drag) to capture a
 * screenshot once the action has been applied — act→observe in a single round-trip.
 */
export interface ScreenshotAfterOptions {
  /** Capture a screenshot after the action; it is returned on `InputResult.screenshot`. */
  screenshot?: boolean;
  /**
   * Settle delay (ms) before that screenshot so it reflects the result rather than a
   * mid-transition view. Capped server-side at 10000ms.
   */
  screenshotDelayMs?: number;
}

export type MouseButton = "left" | "right" | "middle";

/**
 * A drag along a path (decision 55): pressed at the first point, released at the last. `smooth` draws a curve through
 * the points instead of straight segments, `closed` returns to the first point (eight points on a circle make a
 * circle), `stepMs` is the pause between two points (8 ms by default, slower on a watched pace).
 */
export interface StrokeOptions extends ScreenshotAfterOptions {
  smooth?: boolean;
  closed?: boolean;
  stepMs?: number;
  button?: MouseButton;
}

// ── the pen (FEAT-76) ──

/**
 * One sample of a pen stroke. Any field may be left out and keeps the previous sample's value (the first sample
 * starts touching, at pressure 0.5 when it touches, upright, at height 0.3 when it hovers); `t` is milliseconds from
 * the stroke's start (left out: one step at 200 samples a second after the previous one).
 */
export interface PenSample {
  x?: number;
  y?: number;
  t?: number;
  /** The tip touches the screen; false is a hover, the pen in range above it. */
  contact?: boolean;
  /** 0 to 1. */
  pressure?: number;
  /** Degrees, -90 to 90: x leans the top of the pen right, y towards the person. Or altitude and azimuth. */
  tiltX?: number;
  tiltY?: number;
  /** 0 to 90, 90 upright. */
  altitude?: number;
  /** 0 to 360, 0 to the right, clockwise. */
  azimuth?: number;
  /** The barrel's twist, degrees 0 to 360. */
  rotation?: number;
  /** The airbrush wheel, -1 to 1. */
  wheel?: number;
  /** A hover's height, 0 (touching) to 1 (the edge of range). */
  distance?: number;
  /** Barrel buttons held at this sample (1, 2); [] releases them. */
  buttons?: number[];
}

/** A value along a helper stroke's path: one number, or numbers spread evenly from its start to its end. */
export type PenCurve = number | number[];

/**
 * A pen stroke (FEAT-76): give `samples` (a stroke you stored, on their times), or a `path` and a profile and the
 * server samples it. One point is a tap (or a long press with `holdMs`, or a barrel button click with `hover` and
 * `buttons`); `hover` moves the pen above the screen; `tool: "eraser"` turns the pen over.
 */
export interface PenOptions extends ScreenshotAfterOptions {
  tool?: "pen" | "eraser";
  samples?: PenSample[];
  /** [x, y] points, sub-pixel. */
  path?: Array<[number, number]>;
  smooth?: boolean;
  closed?: boolean;
  hover?: boolean;
  pressure?: PenCurve;
  /** Pressure ramps up over the first `in` and down over the last `out` of the path (0 to 0.5 each). */
  taper?: { in?: number; out?: number };
  tiltX?: PenCurve;
  tiltY?: PenCurve;
  altitude?: PenCurve;
  azimuth?: PenCurve;
  rotation?: PenCurve;
  wheel?: PenCurve;
  distance?: number;
  buttons?: number[];
  /** Pixels a second along the path (default 600, slower on a watched pace), or `durationMs` for the whole stroke. */
  speed?: number;
  durationMs?: number;
  /** Samples a second the helper builds, 30 to 500 (default 200). */
  rate?: number;
  /** Keep the pen still at the end this long before it lifts (a tap: 60 ms by default). */
  holdMs?: number;
  /** Leave the pen hovering over the last point after the stroke instead of out of range. */
  stay?: boolean;
}

export type PenSupport = "full" | "reduced" | "none";

/** What a capsule's pen honours (screen info's `pen`). */
export interface PenCaps {
  available: boolean;
  /** Why there is no pen, when there is none. */
  reason?: string;
  /** position, pressure, tilt, rotation, wheel, hover, distance, eraser, buttons, timing. */
  properties?: Record<string, PenSupport>;
  pressureLevels?: number;
  tiltMaxDeg?: number;
  buttons?: number;
  maxRate?: number;
  notes?: string[];
}

/** One sample of a touch contact: where the finger is at `t` ms from the touch's start. */
export interface TouchSample {
  t?: number;
  x: number;
  y: number;
}

/** One finger: it lands at the first point, follows the path and lifts at the end. */
export interface TouchContact {
  /** The finger's points, `[x, y]`, sub-pixel; one point is a finger that stays (a tap, or `holdMs` for longer). */
  path?: Array<[number, number]>;
  /** A curve through the points instead of straight lines. */
  smooth?: boolean;
  /** Or the samples with their own times. */
  samples?: TouchSample[];
  /** When the finger lands, ms from the touch's start. */
  startMs?: number;
  /** The finger's time along its path (default from `speed`). */
  durationMs?: number;
  /** Keep the finger still at the end this long before it lifts. */
  holdMs?: number;
}

/** A gesture the server builds around `x`, `y`. */
export type TouchGesture = 'tap' | 'double_tap' | 'long_press' | 'swipe' | 'pinch' | 'rotate';

/**
 * A touch (FEAT-90): a gesture the server builds, or the fingers themselves (`contacts`), up to 10 at once.
 *
 *   { gesture: 'pinch', x: 640, y: 400, scale: 2 }               // two fingers spread: zoom in
 *   { gesture: 'swipe', x: 640, y: 600, dy: -300, fingers: 2 }   // scrolls in Chrome; most apps scroll with one finger
 *   { gesture: 'rotate', x: 640, y: 400, degrees: 90 }
 */
export interface TouchOptions extends ScreenshotAfterOptions {
  gesture?: TouchGesture;
  x?: number;
  y?: number;
  /** Fingers side by side for a tap, double tap, long press or swipe (default 1). */
  fingers?: number;
  /** A swipe's distance. */
  dx?: number;
  dy?: number;
  /** A pinch's end spread over its start spread: above 1 zooms in, below 1 zooms out. */
  scale?: number;
  /** A rotation's turn in degrees, clockwise on the screen. */
  degrees?: number;
  /** The distance between a pinch's or rotation's fingers at the start (default 200 px), and the line's angle. */
  spread?: number;
  angle?: number;
  /** The fingers themselves, instead of a gesture. */
  contacts?: TouchContact[];
  /** Pixels a second a finger moves (default 1000), or a built gesture's time; samples a second (default 120). */
  speed?: number;
  durationMs?: number;
  rate?: number;
  /** A tap's touch, a long press's length (default 800), or a pause at a swipe's end (no fling). */
  holdMs?: number;
}

/** The answer to a touch: how many fingers landed and how many samples were replayed, over durationMs. */
export interface TouchResult {
  ok: boolean;
  contacts: number;
  samples: number;
  durationMs: number;
  screenshot?: ScreenshotResult;
}

/** Whether the capsule has a touch screen, and how many fingers it tracks (screen info's `touch`). */
export interface TouchCaps {
  available: boolean;
  reason?: string;
  maxFingers?: number;
  maxRate?: number;
  notes?: string[];
}

/**
 * A capture of what the capsule's speaker plays (FEAT-88; Linux desktops from ubuntu-22.04-desktop 2.4.0).
 * `from: "next"` (default) records the next `seconds` and answers after them; `from: "last"` returns the seconds just
 * before the call from what the capsule kept since its first sound call (at most 30 s, at 16 kHz).
 */
export interface AudioCaptureOptions {
  /** 0.1 to 30 (16 at 48 kHz, 17.4 at 44.1 kHz). */
  seconds: number;
  from?: "next" | "last";
  /** Hz: 8000, 16000 (default), 24000, 44100 or 48000; "last" is 16000 only. */
  rate?: 8000 | 16000 | 24000 | 44100 | 48000;
}

/** A capture: a mono 16-bit WAV (base64 in `audio`; `bytes` decodes it) and how loud it is. */
export interface AudioCaptureResult {
  ok: boolean;
  format: "wav";
  rate: number;
  channels: number;
  from: "next" | "last";
  durationMs: number;
  /** How long the capsule had kept sound for "last" (a "last" capture is shorter than asked when it kept less). */
  listeningMs?: number;
  /** Loudness in dBFS: 0 is full scale, -100 the floor. */
  peakDb: number;
  rmsDb: number;
  /** The peak is under -50 dBFS. */
  silent: boolean;
  /** The WAV file, base64. */
  audio?: string;
  /** The WAV file's bytes (added by the SDK). */
  bytes?: Uint8Array;
}

/** Options of a sound played into the capsule's microphone. */
export interface PlayToMicOptions {
  /** true (default) answers after the sound has played; false answers once it starts. */
  wait?: boolean;
}

/** The answer to a sound played into the microphone. */
export interface PlayToMicResult {
  ok: boolean;
  durationMs: number;
  waited: boolean;
}

/** Whether the capsule has sound: a speaker to capture and a microphone to play into (screen info's `audio`). */
export interface AudioCaps {
  available: boolean;
  reason?: string;
  /** The capsule keeps sound for "last" now. */
  listening?: boolean;
  rates?: number[];
  notes?: string[];
}

/** Key options: hold each key or chord down for `holdMs` before it is released (FEAT-90; Linux and Windows desktops). */
export interface KeyOptions extends ScreenshotAfterOptions {
  holdMs?: number;
}

/** The answer to a pen stroke: what was replayed, and the stroke's properties this system dropped or took coarser. */
export interface PenResult {
  ok: boolean;
  samples: number;
  durationMs: number;
  ignored?: string[];
  reduced?: string[];
  screenshot?: ScreenshotResult;
}

// ── deep computer-use (Phase CU): structured introspection + rich primitives ──

/** One accessible UI element with on-screen bounds + a click-ready center (cx,cy). */
export interface UIElement {
  role: string;
  name?: string;
  value?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  states?: string[];
}

/** A UIElement plus its children — the recursive accessibility tree. */
export interface UINode extends UIElement {
  children?: UINode[];
}

/** "screen": what is on the screen now; "all": every element, also those scrolled out or in closed menus. */
export type UITreeScope = "screen" | "all";

export interface UITreeResult {
  /** "atspi" (Linux) | "uia" (Windows) | "none" (daemon absent — degrade to pixels). */
  backend: string;
  roots: UINode[];
  nodeCount?: number;
  truncated?: boolean;
  /** The scope the tree was taken in (absent from a capsule that predates it). */
  scope?: UITreeScope;
  /** How many elements of the listed windows a screen tree left out: scroll, or ask for scope "all". */
  offscreen?: number;
  [key: string]: unknown;
}

/** Match an element by any combination of role / name / value text. */
export interface ElementSelector {
  role?: string;
  name?: string;
  /** match against name OR value. */
  text?: string;
  /** require exact (not substring) match. */
  exact?: boolean;
  /** require a state, e.g. "enabled" | "visible" | "focused". */
  state?: string;
}

export interface FindElementResult {
  backend: string;
  matches: UIElement[];
  count: number;
  [key: string]: unknown;
}

export interface WaitElementResult {
  backend: string;
  found: boolean;
  element?: UIElement;
  waitedMs?: number;
  [key: string]: unknown;
}

export interface ClipboardResult {
  text: string;
  [key: string]: unknown;
}

export interface WindowInfo {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  active?: boolean;
}

export interface WindowListResult {
  windows: WindowInfo[];
  [key: string]: unknown;
}

export interface OCRWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  conf?: number;
}

export interface OCRResult {
  backend: string;
  text: string;
  words?: OCRWord[];
  [key: string]: unknown;
}

// ── the complete toolset (LCU M2.6): act on elements and windows, open things, wait, read the screen ──

/** What an element action does to the element a selector finds. */
export type ElementAction =
  | "set_value"
  | "clear"
  | "toggle"
  | "expand"
  | "collapse"
  | "invoke"
  | "select"
  | "focus"
  | "scroll_into_view";

export interface ElementActionOptions {
  /** The text for set_value; for select, the name of the option to choose inside the element (a combo box or a
   *  list). */
  value?: string;
  /** Only within this window (a part of its title). */
  window?: string;
  /** Which match, when several do (0, the first, in find_element's order). */
  index?: number;
}

export interface ElementActionResult {
  backend: string;
  ok: boolean;
  /** How it was done: pattern (UI Automation), action or text (AT-SPI), keyboard (typed into the focused element). */
  method?: string;
  /** The element as it is afterwards: its value and states (checked, expanded, selected, focused). */
  element?: UIElement;
  [key: string]: unknown;
}

export type WindowAction = "focus" | "minimize" | "maximize" | "restore" | "close" | "move" | "resize";

export interface WindowActionResult {
  ok: boolean;
  /** The window as it is afterwards (absent once closed). */
  window?: WindowInfo;
  [key: string]: unknown;
}

export type OpenKind = "url" | "file" | "app";

export interface OpenResult {
  ok: boolean;
  kind: OpenKind;
  /** The app, desktop entry or handler that was started. */
  launched?: string;
  /** The new window, when asked to wait for it. */
  window?: WindowInfo;
  [key: string]: unknown;
}

/** present, absent, enabled and text are about elements (a selector); window about a window's title;
 *  screen_stable about the screen as a whole. */
export type WaitCondition = "present" | "absent" | "enabled" | "text" | "window" | "screen_stable";

export interface WaitForOptions {
  selector?: ElementSelector;
  /** The element conditions look only in this window; for the window condition it is the title to wait for. */
  window?: string;
  /** For text: what the element's name or value must contain. */
  text?: string;
  /** Default 10000, at most 120000. */
  timeoutMs?: number;
  /** For screen_stable: how long nothing may change (default 600). */
  stableMs?: number;
}

export interface WaitForResult {
  backend: string;
  /** Whether the condition held before the timeout. */
  met: boolean;
  waitedMs: number;
  element?: UIElement;
  window?: WindowInfo;
  [key: string]: unknown;
}

export interface ScreenInfoResult {
  width: number;
  height: number;
  cursor: { x: number; y: number };
  activeWindow?: WindowInfo;
  /** What the capsule's pen honours (FEAT-76). */
  pen?: PenCaps;
  /** Whether the capsule has a touch screen (FEAT-90). */
  touch?: TouchCaps;
  /** Whether the capsule has sound (FEAT-88). */
  audio?: AudioCaps;
  [key: string]: unknown;
}

/**
 * The phone's screen presets (FEAT-59): `phone` 720x1280 at 320 dpi (what a new Android capsule starts at),
 * `phone-large` 1080x2400 at 420, `tablet` 1600x2560 at 320, `tablet-landscape` 2560x1600 at 320.
 */
export type ScreenPreset = "phone" | "phone-large" | "tablet" | "tablet-landscape";

/** A phone screen size of your own: even width and height from 320 to 2560 pixels, dpi 120 to 640 (default 320). */
export interface ScreenSize {
  width: number;
  height: number;
  dpi?: number;
}

/**
 * A desktop's screen sizes (FEAT-111), 96 dpi. 1280x800 is what a desktop starts at. Linux desktop images from 2.6.0
 * change size live to any of them; a Windows desktop to `WINDOWS_DESKTOP_SCREEN_SIZES`.
 */
export type DesktopScreenSize =
  | "1024x768"
  | "1280x720"
  | "1280x800"
  | "1280x1024"
  | "1366x768"
  | "1440x900"
  | "1600x900"
  | "1680x1050"
  | "1920x1080"
  | "1920x1200"
  | "2560x1440"
  | "2560x1600";

/** The screen after a size change: the phone's, or a Linux desktop's (FEAT-111). */
export interface ScreenSizeResult {
  width: number;
  height: number;
  dpi: number;
  /** The phone preset this size is, when it is one. */
  preset?: ScreenPreset;
  /** False when the screen already had this size: nothing changed. */
  changed: boolean;
  /** How long the change took: a few seconds on the phone, milliseconds on a desktop. */
  tookMs: number;
  [key: string]: unknown;
}

// ── run report (Phase CU.5): structured action trace + artifacts = proof of work ──

export interface TraceEvent {
  at: string;
  action: string;
  detail?: Record<string, unknown>;
}

export interface TraceResult {
  sessionId: string;
  events: TraceEvent[];
  count: number;
  [key: string]: unknown;
}

export interface RunArtifact {
  path: string;
  contentB64?: string;
  bytes?: number;
  truncated?: boolean;
  error?: string;
}

/** A provable result of an agent run: the action trace + recordings + pulled deliverables. */
export interface RunReport {
  sessionId: string;
  trace: TraceEvent[];
  recordings: Recording[];
  artifacts: RunArtifact[];
}

export interface RecordingStatus {
  recording: boolean;
  startedAt?: string;
  /** The frame rate the capture runs at (servers from FEAT-97 on). */
  fps?: number;
}

export interface Recording {
  id: string;
  sessionId: string;
  teamId?: string;
  /** video (mp4), graphical (console replay), trace (the run's steps, JSONL) or exec. */
  kind?: string;
  bytes?: number;
  startedAt?: string;
  endedAt?: string;
  /** standard, extended, or run (a run's own recording, kept for the server's retention days). */
  retentionTier?: string;
  /** When the recording is deleted; absent means it is kept until someone deletes it. */
  expiresAt?: string;
  /** @deprecated The API does not send it: read `bytes`. */
  sizeBytes?: number;
  durationMs?: number;
  createdAt?: string;
  [key: string]: unknown;
}

/** The server's recording policy. */
export interface RecordingPolicy {
  /** Linux desktop runs record their screen unless the launch says `record: false` (for the team, when asked for one). */
  desktopDefault: boolean;
  /** Days a run's recordings are kept; 0 keeps them until someone deletes them. */
  retentionDays: number;
  /** The platform's own default, before a team's switch. */
  serverDefault?: boolean;
  /** Linux desktop runs take a receipt of what they change unless the launch says `receipt: false`. */
  receipts?: boolean;
  /** The team's switch, when the policy was read for a team: its own choice, or the platform's default. */
  team?: "default" | "on" | "off";
}

/** One changed file on a receipt, or one folder of many changed files. */
export interface RunFileChange {
  path: string;
  /** For a folder line, the change of most of its files. */
  change: "added" | "changed" | "removed";
  /** How many files changed in a folder line; absent for one file. */
  files?: number;
}

/** A package installed, removed or upgraded during the run. */
export interface RunPackageChange {
  name: string;
  kind: "apt" | "python" | "npm";
  change: "added" | "removed" | "upgraded";
  version?: string;
  /** The version before an upgrade. */
  from?: string;
}

/**
 * A run's receipt: what changed on the computer since the run began, read from inside it (`/etc`, the home folders,
 * `/opt`, `/srv`, `/usr/local`, `/var/www`, and apt, Python and global npm packages). Each list holds at most 200
 * lines; `counts` and `truncated` say what was left out.
 */
export interface RunChanges {
  since: string;
  at: string;
  /** The receipt kept as the capsule ended; a live one can still change. */
  final: boolean;
  files: RunFileChange[];
  /** System settings (`/etc`) and applications' settings (dot files and folders in a home folder). */
  settings: RunFileChange[];
  packages: RunPackageChange[];
  counts: { files: number; settings: number; packages: number };
  truncated?: boolean;
}

/** Whether a run can be undone, and what an undo did. */
export interface RunUndo {
  available: boolean;
  /** Why it cannot be undone now. */
  why?: string;
  /** The capsule that replaced this one when it was undone. */
  to?: string;
  /** The capsule this one undid. */
  of?: string;
}

/**
 * A run counted whole (FEAT-98): how long it ran, its actions and how many times a person took the screen. Counted
 * beside the trace, so the 2,000 steps the trace keeps do not cap them.
 */
export interface RunTotals {
  /** How long the capsule ran: from its launch to its end, or to now while it runs. */
  durationMs: number;
  /** Every step done on the computer (commands, files, screen, pen, touch and browser verbs, screenshots, element reads; each step of a `runActions` call is one). Who has the screen, narration, receipts and undo are not actions. */
  actions: number;
  /** The times a person took the screen: the owner or a live link taking it, or the AI handing it over. */
  takeovers: number;
  firstActionAt?: string;
  lastActionAt?: string;
  /** The counts may miss steps: the service restarted during the run, or the run ended before totals were kept and its trace was cut. */
  partial?: boolean;
}

/** The answer of an undo: the fresh capsule that replaces the undone one. */
export interface UndoResult {
  /** The capsule that was undone; it is destroyed in the background. */
  undone: string;
  sessionId: string;
  resultUrl: string;
  /** The fresh capsule's launch answer (credentials included). */
  capsule: Capsule;
}

/** One step of a run_actions call in a result, with its check. Inputs and outputs are not kept. */
export interface ResultActionsStep {
  i: number;
  do: string;
  ok: boolean;
  ms: number;
  code?: string;
  check?: { do: string; ok: boolean };
}

/** The result of a run: GET /sessions/{id}/result. Live while the capsule runs; kept as long as its recordings. */
export interface RunResult {
  sessionId: string;
  /** The page a person opens to see it (sign in with the capsule's team). */
  resultUrl: string;
  templateId: string;
  size?: string;
  status: string;
  active: boolean;
  createdAt: string;
  endedAt?: string;
  recorded: boolean;
  /** How the run's checks went: each run_actions step's expect, and the check steps of its skill runs. */
  checks: { total: number; passed: number; failed: number; verdict: "passed" | "failed" | "none" };
  /** The action trace, oldest first. A `capsule_actions` step carries `detail.steps` ({@link ResultActionsStep}). */
  steps: TraceEvent[];
  stepsFrom: "live" | "stored" | "none";
  truncated?: boolean;
  /** The capsule's recordings, newest first, each with the API path that streams it. */
  recordings: Array<Recording & { path: string }>;
  /** The screen capture running now, if any, with its frame rate (servers from FEAT-97 on). */
  recording?: { startedAt: string; owner: "launch" | "person" | "lesson"; fps?: number };
  /** The skill runs on this capsule (without their steps). */
  runs?: Array<Record<string, unknown>>;
  /** The launch takes a receipt of what the run changes (`capsule.changes()`). */
  receipt?: boolean;
  /** The receipt kept when the capsule ended. */
  changes?: RunChanges;
  /** Whether `capsule.undo()` would put the computer back now. */
  undo?: RunUndo;
  /** The whole run counted: duration, actions and takeovers (servers from FEAT-98 on). */
  totals?: RunTotals;
  [key: string]: unknown;
}

export interface RecordingList {
  recordings: Recording[];
  [key: string]: unknown;
}

export interface Snapshot {
  id: string;
  sessionId?: string;
  teamId?: string;
  name?: string;
  /** What the snapshot holds on disk: its copy-on-write delta from the capsule's image, in bytes (what is billed). */
  bytes?: number;
  /** @deprecated Read `bytes`. A copy of it the SDK fills in (the API never sent `sizeBytes`; BUG-128). */
  sizeBytes?: number;
  golden?: string;
  version?: string;
  region?: string;
  nodeId?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface SnapshotList {
  snapshots: Snapshot[];
  [key: string]: unknown;
}

/** A saved template ("Your templates" library — a launchable snapshot, §29). */
export interface Template {
  id: string;
  teamId?: string;
  name?: string;
  /** The template's stored layer, in bytes (what is billed). */
  bytes?: number;
  /** @deprecated Read `bytes`. A copy of it the SDK fills in (the API never sent `sizeBytes`; BUG-128). */
  sizeBytes?: number;
  home?: string;
  createdAt?: string;
  [key: string]: unknown;
}

/** A Bucket-B marketplace bundle with live availability (§30). */
export interface Bundle {
  id: string;
  displayName?: string;
  description?: string;
  software?: string[];
  category?: string;
  icon?: string;
  availability?: "instant" | "on_demand" | "unavailable" | string;
  [key: string]: unknown;
}

export type VolumeHome = "local" | "storage" | string;

export interface Volume {
  id: string;
  teamId?: string;
  name: string;
  sizeGb: number;
  home?: VolumeHome;
  status?: string;
  attachedTo?: string | null;
  region?: string;
  nodeId?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface VolumeList {
  volumes: Volume[];
  [key: string]: unknown;
}

export interface CreateVolumeOptions {
  name: string;
  /** Size in gibibytes. */
  sizeGb: number;
  teamId?: string;
  region?: string;
}

export interface VolumeAttachResult {
  volume?: Volume;
  device?: string;
  mountPath?: string;
  [key: string]: unknown;
}

export interface TeamSummary {
  id: string;
  name?: string;
  role?: string;
  [key: string]: unknown;
}

export interface BillingBalance {
  totalCredits: number;
  [key: string]: unknown;
}

export interface ApiKey {
  id: string;
  teamId: string;
  name: string;
  prefix: string;
  scopes: string[];
  spendCapCredits?: number | null;
  spendAlertThreshold?: number | null;
  spendUsedCredits?: number;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
}

export interface CreateApiKeyOptions {
  name: string;
  scopes: string[];
  spendCapCredits?: number;
  spendAlertThreshold?: number;
}

/** The plaintext key is returned exactly once, on creation. */
export interface CreatedApiKey {
  apiKey: ApiKey;
  key: string;
}

export type Permission = "read-only" | "interactive";

export interface GuestInvite {
  email: string;
  permission: Permission;
}

export interface GuestInviteResult {
  email: string;
  shareId: string;
  passkey: string;
  expiresAt: string;
  [key: string]: unknown;
}

export interface SessionGuest {
  id: string;
  sessionId: string;
  guestEmail: string;
  permission: Permission;
  status: string;
  createdAt?: string;
  expiresAt?: string;
  [key: string]: unknown;
}

// ---- Demo links (Path B) ----

export type DemoPermission = "interactive" | "read-only";

/**
 * A run of one of your team's saved skills, started on each visitor's capsule as soon as it exists (FEAT-140). The
 * visitor reads what its `say` steps say and which checks pass; a run that waits is cancelled.
 */
export interface DemoStartRun {
  /** The skill's name or `skl_` id. */
  skill: string;
  /** The procedure to run (default `main`). */
  procedure?: string;
  inputs?: Record<string, unknown>;
  /** Destroy the visitor's capsule a few seconds after the run ends; otherwise it stays theirs until `ttlMinutes`. */
  endCapsule?: boolean;
}

export interface DemoLink {
  id: string;
  teamId: string;
  name: string;
  templateId: string;
  size: string;
  region?: string;
  permission: DemoPermission;
  ttlMinutes: number;
  maxConcurrent: number;
  requireEmail: boolean;
  record: boolean;
  active: boolean;
  launchCount: number;
  createdAt: string;
  /** The saved template (snapshot) each visitor capsule restores; absent when the link boots `templateId` as is. */
  snapshotId?: string;
  /** The page the visitor's capsule browser opens, full screen, on start (desktops). */
  startUrl?: string;
  /** The skill run each visitor's capsule starts with. */
  startRun?: DemoStartRun;
  [key: string]: unknown;
}

export interface CreateDemoOptions {
  name: string;
  /** The image each visitor capsule boots. Optional with `snapshotId`: the link then takes the snapshot's own image. */
  templateId?: string;
  /**
   * One of your team's saved templates (`client.templates.list()`, `cap templates`): each visitor gets a copy of it,
   * your app already installed, instead of a bare image.
   */
  snapshotId?: string;
  /** Desktops only: an http or https page the capsule's browser opens, full screen, when a visitor starts. */
  startUrl?: string;
  /** A saved skill to replay on each visitor's capsule as soon as it starts. */
  startRun?: DemoStartRun;
  teamId?: string;
  size?: string;
  region?: string;
  permission?: DemoPermission;
  ttlMinutes?: number;
  maxConcurrent?: number;
  requireEmail?: boolean;
  record?: boolean;
}

export interface DemoSession {
  id: string;
  demoLinkId: string;
  sessionId: string;
  visitorEmail?: string;
  recordingId?: string;
  status: "active" | "ended";
  durationSeconds: number;
  startedAt: string;
  endedAt?: string;
  /** The run the link's `startRun` began on this visit's capsule. */
  runId?: string;
  [key: string]: unknown;
}

/** Catalog artifact (golden image / template metadata). */
export interface CatalogArtifact {
  id: string;
  kind?: string;
  bucket?: string;
  status?: string;
  versions?: unknown[];
  [key: string]: unknown;
}

// ---- live computer use (Phase LCU): the shared screen, who drives it, console links ----

/** Who holds a desktop capsule's shared screen. */
export type ControlState = "free" | "agent" | "human";

/** The "who is driving" state of a desktop capsule's shared screen. */
/** How the AI's input plays on a watched screen (LCU M2.7). natural and presentation glide the pointer to each
 *  target, type at a readable rate and leave a beat between the steps of a run; fast (the default) is machine speed. */
export type Pace = "fast" | "natural" | "presentation";

/**
 * How carefully the AI checks its work on a screen (decision 55): quick (plan the whole job, run it in as few runs as
 * possible, look only to learn something or when a step failed), balanced (the default) or careful (look after every
 * step).
 */
export type Care = "quick" | "balanced" | "careful";

export interface ControlStatus {
  sessionId: string;
  /** free: nobody holds it. agent: the AI is acting (each input renews a 45 s lease). human: a person holds it. */
  state: ControlState;
  /** Who made the latest change: agent | owner | link | system. */
  by?: string;
  /** The latest handoff message: what the AI asked a person to do, or what the person said handing back. */
  note?: string;
  /** True while the AI has handed the screen to a person and waits to get it back. */
  handoff?: boolean;
  since: string;
  /** When the AI's hold ends without further input (agent state only). */
  leaseUntil?: string;
  /** Increases on every change. */
  version: number;
  /** How the AI's input plays on this screen: natural or presentation; absent means fast. */
  pace?: Pace;
  /**
   * Visible mode (Phase HYB): the person wants to watch the whole task, so do every step on the screen. Absent (off),
   * work through commands first (files, installs, settings, scripts, data) and use the screen when it matters.
   */
  visible?: boolean;
  /** How carefully the AI checks its work (decision 55): quick or careful; absent means balanced. */
  care?: Care;
}

/** Result of one long-poll on the control state. */
export interface ControlWaitResult {
  /** False when the wait timed out with no change. */
  changed: boolean;
  control: ControlStatus;
}

/** Result of waiting for a person to hand the screen back. */
export interface HandbackResult {
  /** True when the screen came back (state is no longer human). False on timeout. */
  handedBack: boolean;
  control: ControlStatus;
  /** What the person said when handing back, if anything. */
  note?: string;
  /** From the handoff (FEAT-91): the one-tap control link to the screen, until `linkExpiresAt` (30 minutes). */
  link?: string;
  linkExpiresAt?: string;
  /** From the handoff: true when the capsule's owner is being mailed the note and the link. */
  emailed?: boolean;
}

/**
 * The answer to a handoff (FEAT-91): the control status, the one-tap control link to the screen (30 minutes, no
 * sign-in, works on a phone; empty when the capsule cannot give one) and whether the owner is being mailed (not
 * with `notify: false`, nor within two minutes of the capsule's last mail, nor past 20 an hour for one owner).
 */
export interface HandoffStatus extends ControlStatus {
  link?: string;
  linkExpiresAt?: string;
  emailed: boolean;
}

/**
 * A question to the capsule's person with fixed answers (FEAT-91), and how it ended. `link` (the answer page: no
 * sign-in, works on a phone) and `emailed` come only in the answer to `ask` itself.
 */
export interface AskStatus {
  askId: string;
  sessionId: string;
  question: string;
  options: string[];
  status: "open" | "answered" | "cancelled" | "expired";
  answer?: string;
  /** owner (through the API or the app) or link (the answer page). */
  answeredBy?: "owner" | "link";
  answeredAt?: string;
  createdAt: string;
  expiresAt: string;
  link?: string;
  emailed?: boolean;
}

/** Options of an ask. */
export interface AskOptions {
  /** Wait for the answer (default true), up to `timeoutMs` (10 minutes); the ask itself stays open `ttlSec`. */
  wait?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** How long the question stays open: 60 s to a day, an hour by default. */
  ttlSec?: number;
  /** Mail the capsule's owner the question and the answer link. Default true. */
  notify?: boolean;
  /** Called with the ask (its link) before the wait starts, to show the link to your person. */
  onAsk?: (a: AskStatus) => void;
}

/** Options of a handoff. */
export interface HandoffOptions {
  /** Wait until the person hands back (default true), up to `timeoutMs` (10 minutes). */
  wait?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Mail the capsule's owner the note and a one-tap link to the screen (FEAT-91). Default true. */
  notify?: boolean;
  /** Called with the handoff's answer (its link) before the wait starts, to show the link to your person. */
  onHandoff?: (h: HandoffStatus) => void;
}

/** A console link: a signed, expiring URL that opens the live console without a login. */
export interface ConsoleLink {
  url: string;
  token: string;
  /** view: watch only. control: watch, take the screen and hand it back. */
  mode: "view" | "control";
  expiresAt: string;
}

// ---- Skills (Phase SK, decision 56): learn once, repeat in minutes ----

/** tool: operate an application (replayable); way: how an expert works (rules and examples the AI follows). */
export type SkillKind = "tool" | "way";
export type SkillStatus = "active" | "archived";
/** Every write makes a new version; only an approved version runs. */
export type SkillVersionState = "draft" | "proposed" | "current" | "old" | "rejected";
export type SkillSource = "ai" | "lesson" | "edit" | "fix" | "import" | "relearn" | "environment";

export interface SkillApp {
  name: string;
  version?: string;
  os?: "linux" | "windows";
}

export interface SkillStats {
  runs: number;
  succeeded: number;
  failed: number;
  avgMs?: number;
  replayedSteps: number;
  askedSteps: number;
  lastRunAt?: string;
  lastRunStatus?: string;
}

/** A skill in a team's library. currentVersion is the version that runs (absent while none is current). */
export interface Skill {
  skillId: string;
  teamId: string;
  ownerSubject?: string;
  name: string;
  description: string;
  kind: SkillKind;
  apps?: SkillApp[];
  status: SkillStatus;
  currentVersion?: number;
  latestVersion: number;
  stats: SkillStats;
  rehearseWeekly?: boolean;
  /** Who turned the weekly rehearsal on: it launches its capsules as them. */
  rehearseBy?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

/** A file of a skill folder besides SKILL.md and capsulate/skill.json. */
export interface SkillFile {
  path: string;
  size: number;
  sha256: string;
  contentType?: string;
}

export interface SkillCheckResult {
  name: string;
  ok: boolean;
  error?: string;
  ms?: number;
}

export interface SkillRehearsal {
  runId: string;
  status: "running" | "passed" | "failed";
  fingerprint?: SkillCheckResult[];
  checks?: SkillCheckResult[];
  error?: string;
  at: string;
  ms?: number;
}

/** Maps a frame's own coordinates to the screen: screen = origin + scale * (x, y); clamp keeps strokes inside. */
export interface Frame {
  origin: [number, number];
  scale: number;
  clamp?: [[number, number], [number, number]];
}

export interface SkillParam {
  type: "string" | "number" | "integer" | "boolean" | "point" | "points" | "object" | "array" | "any";
  description?: string;
  required?: boolean;
  default?: unknown;
  enum?: unknown[];
  pattern?: string;
}

/** A step of a procedure: a run step, which may use {{param}}, `frame` and `save`, or a skill-only step (use,
 *  ask, check, pixel, menus). */
export type SkillStep = Record<string, unknown> & { do: string };

/** A named, parameterized list of steps. */
export interface SkillProcedure {
  description?: string;
  params?: Record<string, SkillParam>;
  steps: SkillStep[];
}

export interface SkillEnvironment {
  os?: "linux" | "windows";
  /** A catalog template (ubuntu-22.04-desktop). */
  image?: string;
  /** A saved template with the software installed (preferred). */
  snapshotId?: string;
  size?: string;
  /** A procedure run after a launch. */
  setup?: string;
  fingerprint?: Array<{ exec: string[]; contains?: string }>;
}

/** capsulate/skill.json: the part only Capsulate runs. */
export interface SkillSpec {
  schema?: number;
  kind?: SkillKind;
  apps?: SkillApp[];
  environment?: SkillEnvironment;
  frames?: Record<string, Frame>;
  inputs?: Record<string, SkillParam>;
  procedures?: Record<string, SkillProcedure>;
  checks?: Array<{ name: string; description?: string; steps: SkillStep[] }>;
  traps?: Array<{ title: string; detail?: string; fix?: string }>;
}

/** One immutable version of a skill's content. */
export interface SkillVersion {
  skillId: string;
  teamId?: string;
  version: number;
  state: SkillVersionState;
  source: SkillSource;
  sourceRef?: string;
  note?: string;
  /** SKILL.md (Agent Skills, agentskills.io); empty in version lists. */
  skillMd: string;
  spec: SkillSpec;
  files?: SkillFile[];
  rehearsal?: SkillRehearsal;
  createdBy?: string;
  createdAt: string;
  [key: string]: unknown;
}

/** A skill with one version's content (the current one unless another was asked for). */
export interface SkillDetail {
  skill: Skill;
  version?: SkillVersion;
}

export interface SkillFileInput {
  path: string;
  /** Text content, or contentB64 for bytes. */
  content?: string;
  contentB64?: string;
  contentType?: string;
}

/**
 * A skill or a new version. Give the SKILL.md whole (skillMd), or name, description and instructions (its Markdown
 * body). A new version keeps what it leaves out from its base version (default the latest). A new skill's first
 * version is current; a later one is proposed (current only with force, skipping the rehearsal).
 */
export interface SkillWriteInput {
  teamId?: string;
  skillMd?: string;
  name?: string;
  description?: string;
  instructions?: string;
  spec?: SkillSpec;
  files?: SkillFileInput[];
  removeFiles?: string[];
  note?: string;
  state?: "draft" | "proposed" | "current";
  force?: boolean;
  source?: SkillSource;
  sourceRef?: string;
  baseVersion?: number;
}

/** A skill folder as a zip (bytes or base64), or its parts. */
export interface SkillImportInput {
  teamId?: string;
  zip?: Uint8Array | ArrayBuffer;
  zipB64?: string;
  skillMd?: string;
  spec?: SkillSpec;
  files?: SkillFileInput[];
  state?: "draft" | "proposed" | "current";
  force?: boolean;
  note?: string;
}

/** What a capsule launched for a skill reports: the skill and version it was launched from, and when the skill has
 *  a setup procedure, how it went. The capsule is created either way. */
export interface SkillLaunch {
  skillId: string;
  name: string;
  version: number;
  setup?: string;
  /** The setup as one run step (`use`): ok, or the error of the step inside it that failed. */
  setupResult?: { i: number; do: string; ok: boolean; result?: unknown; status?: number; code?: string; error?: string; ms: number };
}

/** Save a capsule as a skill's environment: a saved template, then a version that launches from it. */
export interface SkillEnvironmentInput {
  sessionId: string;
  /** The procedure a launch runs once the capsule is ACTIVE ("" removes it; left out keeps the base version's). */
  setup?: string;
  /** Default the capsule's size. */
  size?: string;
  note?: string;
  /** The new version's state: proposed while another version is current (current with force). */
  state?: "draft" | "proposed" | "current";
  force?: boolean;
}

export interface SkillEnvironmentResult {
  snapshot: Snapshot;
  skill: Skill;
  version: SkillVersion;
}

/** A pixel's colour (POST /sessions/:id/pixel). */
export interface PixelResult {
  x: number;
  y: number;
  /** #rrggbb */
  color: string;
  r: number;
  g: number;
  b: number;
}

/** A menu entry; a top-level menu carries its items. */
export interface MenuItem {
  name: string;
  shortcut?: string;
  enabled: boolean;
  checked?: boolean;
  /** The entry opens a submenu. */
  submenu?: boolean;
  x?: number;
  y?: number;
  items?: MenuItem[];
}

/** A window's menu bar with every menu's items (POST /sessions/:id/menus). */
export interface MenusResult {
  window?: string;
  menus: MenuItem[];
}

// ---- Runs (Phase SK): a skill's procedure in the background, waiting for you where run_actions stops ----

export type RunStatus = "queued" | "running" | "needs_input" | "needs_help" | "succeeded" | "failed" | "cancelled";

/** Start a run: on a capsule (sessionId), or launch: true to start the skill's environment for it. */
/** Who runs a task's model (decision 95): the Capsulate model, paid in credits, or the team's own key, named as it
 *  is saved in the team's model keys (never the key itself). agent "claude-code" runs Claude Code inside a Linux
 *  capsule with the team's Anthropic key instead of the Capsulate agent. */
export interface RunModel {
  provider: "capsulate" | "anthropic" | "openai";
  /** A model id; left out, the server picks its default for the provider. */
  name?: string;
  /** The name of the team's model key, for anthropic or openai. */
  key?: string;
  agent?: "claude-code";
}

/** A run's own fences, under the server's. For a task, maxSteps counts the model's actions and maxCredits caps the
 *  credits its tokens may cost on the Capsulate model. */
export interface RunLimits {
  maxMinutes?: number;
  maxSteps?: number;
  maxCredits?: number;
}

/** What a task's model used. tokenCredits is charged only on the Capsulate model; the capsule's time is billed as always. */
export interface RunUsage {
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  tokenCredits?: number;
}

/** GET /runs/models: which models the team's task may run on now. */
export interface RunModelOptions {
  /** Model runs are switched on on this server. */
  on: boolean;
  capsulate: {
    available: boolean;
    /** Why the Capsulate model is not open to the team now (buy credits, the free run was used, ...). */
    reason?: string;
    models?: string[];
    marginPercent?: number;
    ceilingCredits?: number;
    /** The team's next run on the Capsulate model is the account's one free run. */
    freeRun?: boolean;
    minutes?: number;
    steps?: number;
  };
}

export interface RunStartInput {
  teamId?: string;
  sessionId?: string;
  skill?: string;
  version?: number;
  /** The procedure to run (default main) when steps are left out. */
  procedure?: string;
  inputs?: Record<string, unknown>;
  /** Steps to run instead of a procedure; they may call the skill's procedures with use. */
  steps?: Array<Record<string, unknown> & { do: string }>;
  frames?: Record<string, { origin: [number, number]; scale: number; clamp?: [[number, number], [number, number]] }>;
  /** Launch a capsule from the skill's environment for the run (destroyed after, unless keep). */
  launch?: boolean;
  keep?: boolean;
  label?: string;
  /** A job in plain words for model to do, instead of a skill or steps. */
  task?: string;
  model?: RunModel;
  /** Launch a capsule for a task when sessionId is left out: the body capsules.create takes
   *  ({ templateId, size, ... }), without teamId. Destroyed after the run unless keep. */
  capsule?: Record<string, unknown>;
  /** A task's own limits. */
  limits?: RunLimits;
}

/** A file for a task: copied to the desktop before the model starts, and named in the task's words. content is text
 *  (written as UTF-8) or bytes. */
export interface TaskFile {
  /** The file's name on the desktop: no folder, no leading dot. */
  name: string;
  content: string | Uint8Array;
}

/** What a task needs besides its words. */
export type RunTaskOptions = Omit<RunStartInput, "task" | "skill" | "version" | "procedure" | "inputs" | "steps" | "frames" | "launch"> & {
  /** The task's variables. With capsule they go in its launch body (the server keeps their names, never their values);
   *  with sessionId they are set on the capsule as secret variables before the task starts. Terminals and programs
   *  the model opens in the desktop see them, and so does Claude Code. */
  env?: Record<string, string>;
  /** Files the model finds on the desktop (filesDir), copied before the task starts; the task's words name them.
   *  Needs sessionId: launch the capsule first (capsules.create), since a capsule the run launches cannot take
   *  them yet. At most 5 files of 10 MiB each. */
  files?: TaskFile[];
  /** Where files go (default /home/capsulate/Desktop, a Linux desktop's Desktop folder). */
  filesDir?: string;
};

/** One executed step of a run. kind: replayed (as stored), model (a task's model chose it), asked, checked, fixed,
 *  skipped or failed. */
export interface RunStepRecord {
  seq: number;
  where?: string;
  i: number;
  do: string;
  kind: "replayed" | "model" | "asked" | "checked" | "fixed" | "skipped" | "failed";
  ok: boolean;
  error?: string;
  ms: number;
  result?: unknown;
  at: string;
}

/** What a waiting run needs: an answer (reason ask) or a way past a step (step_failed, check_failed,
 *  human_in_control, interrupted). */
export interface RunWaiting {
  reason: "ask" | "step_failed" | "check_failed" | "human_in_control" | "interrupted";
  question?: string;
  gives?: string[];
  options?: string[];
  context?: string;
  where?: string;
  step?: Record<string, unknown> & { do: string };
  error?: string;
  since: string;
}

export interface Run {
  runId: string;
  teamId: string;
  kind: "run" | "rehearsal";
  skillId?: string;
  skillName?: string;
  version?: number;
  procedure?: string;
  sessionId?: string;
  launched?: boolean;
  keep?: boolean;
  status: RunStatus;
  inputs?: Record<string, unknown>;
  startedBy?: string;
  label?: string;
  /** A task's words, its model (the key by name only), what it used and its last words. */
  task?: string;
  model?: RunModel;
  usage?: RunUsage;
  report?: string;
  /** The account's one free run on the Capsulate model: its tokens are not charged. */
  freeRun?: boolean;
  /** The timeline (the last 500 steps), or the steps after `after`. */
  steps?: RunStepRecord[];
  /** Steps executed so far. */
  done: number;
  replayed: number;
  asked: number;
  fixed: number;
  waiting?: RunWaiting;
  outcome?: { variables?: Record<string, unknown>; proposedVersion?: number; checks?: SkillCheckResult[]; fingerprint?: SkillCheckResult[] };
  error?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  updatedAt: string;
  /** Time spent working (waiting for you does not count). */
  workMs: number;
}

/** Answer a waiting run: values (for an ask), steps to run instead, or action retry or skip. */
export interface RunContinueInput {
  values?: Record<string, unknown>;
  steps?: Array<Record<string, unknown> & { do: string }>;
  action?: "retry" | "skip";
  note?: string;
}

export interface RunListOptions {
  teamId?: string;
  skill?: string;
  sessionId?: string;
  status?: RunStatus | string;
  kind?: "run" | "rehearsal";
  limit?: number;
}

// ---- the inbox (Phase SK): what waits for someone in a team ----

export type InboxKind = "run_needs_input" | "run_needs_help" | "version_proposed" | "lesson_ready" | "rehearsal_failed" | "fingerprint_drift";

export interface InboxItem {
  kind: InboxKind;
  id: string;
  teamId: string;
  skillId?: string;
  skillName?: string;
  version?: number;
  runId?: string;
  lessonId?: string;
  title: string;
  detail?: string;
  at: string;
}

// ---- Lessons (Phase SK): teaching sessions a skill is learned from ----

export type LessonStatus = "recording" | "paused" | "processing" | "ready" | "failed" | "discarded";

export interface Lesson {
  lessonId: string;
  teamId: string;
  ownerSubject?: string;
  title: string;
  goal?: string;
  /** human: a person teaches on the shared screen; ai: the AI teaches itself with a goal. */
  mode: "human" | "ai";
  sessionId: string;
  os?: string;
  skillId?: string;
  status: LessonStatus;
  /** voiceLanguage: the language the voice is turned into text in; absent: the speech model guessed it. */
  options: { video?: boolean; voice?: boolean; voiceLanguage?: string; keyframes: boolean };
  artifacts: {
    /** The screen videos (Linux, when the lesson asked for video), one for each stretch it recorded (a pause ends one). */
    recordings?: string[];
    frames: number;
    audioChunks?: number;
    /** Some of the voice became text (the digest's voice). */
    transcript?: boolean;
    /** The voice's parts: a pause or the microphone turned off ends one. */
    audio?: Array<{ part: number; start: number; chunks: number; last?: boolean; done?: boolean; error?: string }>;
    envDiff?: LessonEnvDiff;
    draftSkill?: string;
    draftVersion?: number;
    /** What captures the person's input: xrecord (Linux), llhook (Windows), none (the capsule cannot). */
    recorder?: string;
  };
  eventCount: number;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  createdAt: string;
  updatedAt: string;
  pausedMs?: number;
}

/** What changed on the capsule during a lesson: packages installed, files changed, applications seen. */
export interface LessonEnvDiff {
  packages?: string[];
  files?: string[];
  apps?: string[];
}

export interface LessonStartInput {
  teamId?: string;
  title: string;
  /** What the lesson should achieve: the AI's goal, or what the person will show. */
  goal?: string;
  mode?: "human" | "ai";
  sessionId: string;
  /** A skill this lesson teaches or improves (name or skl_ id). */
  skillId?: string;
  video?: boolean;
  /** The teacher's voice is recorded (send it with lessons.addAudio) and turned into text. */
  voice?: boolean;
  /** With voice: the language the teacher speaks, a code such as "en" or "fa" (the API reference lists them).
   *  "auto" or none lets the speech model guess it, which can go wrong. */
  voiceLanguage?: string;
  noKeyframes?: boolean;
}

export interface LessonEvent {
  seq: number;
  /** ms after the lesson started (pauses left out). */
  t: number;
  actor: "human" | "ai" | "system";
  type: string;
  data?: Record<string, unknown>;
}

/** One step of a lesson in plain words; `step` is the action as a procedure step (an AI step as it ran, a person's
 *  from what the recorder saw: an element by its role and name where it saw one, else the place on the screen). */
export interface DigestStep {
  n: number;
  t: number;
  actor: string;
  type: string;
  window?: string;
  says: string;
  element?: { role?: string; name?: string; value?: string; x?: number; y?: number; w?: number; h?: number; path?: string[]; app?: string; window?: string; password?: boolean };
  text?: string;
  masked?: boolean;
  frame?: number;
  step?: Record<string, unknown> & { do: string };
  ok?: boolean;
}

/** A lesson ready to be turned into a skill. */
export interface LessonDigest {
  lesson: Lesson;
  steps: DigestStep[];
  omitted?: number;
  notes?: DigestStep[];
  voice?: Array<{ t: number; end: number; text: string }>;
  windows?: string[];
  envDiff?: LessonEnvDiff;
  frames?: number[];
  durationMs: number;
  /** How to turn the digest into a skill. */
  guide: string;
}

// ---- Webhooks (FEAT-91) ----

/** The event types a webhook gets. */
export type WebhookEventType = "capsule.handoff" | "capsule.handback" | "capsule.ask" | "capsule.ask.answered";

/** A team's webhook. `secret` is only in the answer to `create` and `rotateSecret`. */
export interface Webhook {
  id: string;
  url: string;
  /** The event types it gets; empty means every event, new types included. */
  events: WebhookEventType[];
  description?: string;
  createdAt: string;
  /** The signing secret (`whsec_...`): keep it on the receiving server. */
  secret?: string;
  /** After a rotation, the old secret also signs until then. */
  previousSecretValidUntil?: string;
}

/** One event sent to one webhook, retried until delivered or about 9 hours have passed. */
export interface WebhookDelivery {
  /** The webhook-id header, the same on every attempt: deduplicate on it. */
  id: string;
  type: WebhookEventType | "webhook.test";
  status: "pending" | "delivered" | "failed";
  attempts: number;
  nextAttemptAt?: string;
  lastStatusCode?: number;
  lastError?: string;
  lastAttemptAt?: string;
  deliveredAt?: string;
  createdAt: string;
}

/** The answer to a test send. */
export interface WebhookTestResult {
  ok: boolean;
  delivery: WebhookDelivery;
}

/** A delivery's body. */
export interface WebhookEvent<T = Record<string, unknown>> {
  type: WebhookEventType | "webhook.test";
  timestamp: string;
  data: T;
}
