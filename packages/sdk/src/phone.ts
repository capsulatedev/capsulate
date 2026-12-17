// The phone of an Android capsule (FEAT-44): the computer-use verbs with `surface: "android"`, in the phone's own
// pixels (720x1280 by default). The capsule's screen shows the phone too, so the desktop verbs work on it as a mirror;
// these go to the phone itself: its element tree (backend "android"), taps, typing in any script, keys, swipes, a
// stylus (FEAT-77), multi-finger touch (FEAT-90) and screenshots. A phone request on a capsule without a phone fails (409 no_phone); it never falls
// back to the desktop. A phone that is still waking up (right after a take) is waited for: see PHONE_READY_WAIT_MS.
//
//   const phone = capsule.phone;
//   await phone.tapElement({ name: "Settings" });
//   await phone.waitElement({ text: "Network" });
//   await phone.back();

import { CapsulateError } from "./errors.js";
import type { Http } from "./http.js";
import type {
  ElementAction,
  ElementActionOptions,
  ElementActionResult,
  ElementSelector,
  FindElementResult,
  InputResult,
  PenOptions,
  PenResult,
  ScreenInfoResult,
  ScreenPreset,
  ScreenSize,
  ScreenSizeResult,
  ScreenshotAfterOptions,
  ScreenshotOptions,
  ScreenshotResult,
  TouchOptions,
  TouchResult,
  UIElement,
  UITreeResult,
  WaitElementResult,
} from "./types.js";

const enc = encodeURIComponent;
const SURFACE = "android";

function shot(opts: ScreenshotAfterOptions): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (opts.screenshot) f.screenshot = true;
  if (opts.screenshotDelayMs != null) f.screenshotDelayMs = opts.screenshotDelayMs;
  return f;
}

/**
 * How long a phone call waits, at most, for a phone that is still waking up (BUG-73): right after a take from the warm
 * pool the phone needs a few seconds, after a cold create up to about 25 s. The API answers 503 `phone_not_ready` with
 * a Retry-After then, having done nothing, and the call waits and tries again until this much time has passed.
 */
export const PHONE_READY_WAIT_MS = 60_000;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Phone {
  /** How long each call waits for a waking phone; 0 fails at once with the 503 (see PHONE_READY_WAIT_MS). */
  readyWaitMs = PHONE_READY_WAIT_MS;

  constructor(
    private readonly http: Http,
    readonly sessionId: string,
  ) {}

  private async post<T>(route: string, body: Record<string, unknown>): Promise<T> {
    const started = Date.now();
    for (;;) {
      try {
        return await this.http.post<T>(`/sessions/${enc(this.sessionId)}/${route}`, {
          sessionId: this.sessionId,
          surface: SURFACE,
          ...body,
        });
      } catch (err) {
        // Only a 503 with a Retry-After is "not up yet, nothing done": a refusal (409 no_phone) or a failure (502)
        // comes back at once.
        if (!(err instanceof CapsulateError) || err.status !== 503 || err.retryAfterSec === undefined) throw err;
        const waitMs = err.retryAfterSec * 1_000;
        if (Date.now() - started + waitMs > this.readyWaitMs) throw err;
        await pause(waitMs);
      }
    }
  }

  /** The phone's screen as PNG (or JPEG, scaled, a region), in the phone's pixels. */
  screenshot(opts: ScreenshotOptions = {}): Promise<ScreenshotResult> {
    return this.post("screenshot", { ...opts });
  }

  /** Tap at (x, y); `count: 2` taps twice. */
  tap(x: number, y: number, opts: { count?: number } & ScreenshotAfterOptions = {}): Promise<InputResult> {
    return this.post("click", { x, y, button: "left", count: opts.count ?? 1, ...shot(opts) });
  }

  /** Press and hold at (x, y), as a finger does to open a context menu. */
  longPress(x: number, y: number, opts: ScreenshotAfterOptions = {}): Promise<InputResult> {
    return this.post("click", { x, y, button: "right", count: 1, ...shot(opts) });
  }

  /**
   * Swipe from (x1, y1) to (x2, y2). `hold` presses and holds first, then moves: what moves an app icon or a list row.
   */
  swipe(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    opts: { hold?: boolean } & ScreenshotAfterOptions = {},
  ): Promise<InputResult> {
    return this.post("drag", { x1, y1, x2, y2, button: opts.hold ? "right" : "left", ...shot(opts) });
  }

  /** A finger along a path: pressed at the first point, released at the last (`stepMs` between two points). */
  stroke(
    points: Array<[number, number]>,
    opts: { smooth?: boolean; closed?: boolean; stepMs?: number; hold?: boolean } & ScreenshotAfterOptions = {},
  ): Promise<InputResult> {
    const [x1, y1] = points[0] ?? [0, 0];
    const [x2, y2] = points[points.length - 1] ?? [0, 0];
    return this.post("drag", {
      x1,
      y1,
      x2,
      y2,
      path: points,
      ...(opts.smooth ? { smooth: true } : {}),
      ...(opts.closed ? { closed: true } : {}),
      ...(opts.stepMs ? { stepMs: opts.stepMs } : {}),
      button: opts.hold ? "right" : "left",
      ...shot(opts),
    });
  }

  /**
   * A stylus stroke on the phone (FEAT-77), the desktop pen's options in the phone's pixels: Android apps get the
   * stylus or eraser with pressure, tilt, hover and the two stylus buttons. Screen info's `pen` says what it honours.
   */
  pen(opts: PenOptions): Promise<PenResult> {
    const { screenshot, screenshotDelayMs, ...body } = opts;
    return this.post("pen", { ...body, ...shot({ screenshot, screenshotDelayMs }) });
  }

  /**
   * A touch with one to ten fingers on the phone's screen (FEAT-90), the desktop touch's options in the phone's
   * pixels: a gesture (tap, double_tap, long_press, swipe, pinch, rotate) or the fingers themselves. Each finger is a
   * pointer of Android's touch events, so a pinch zooms a map or a photo. Screen info's `touch` says whether the phone
   * has its touch screen.
   */
  touch(opts: TouchOptions): Promise<TouchResult> {
    const { screenshot, screenshotDelayMs, ...body } = opts;
    return this.post("touch", { ...body, ...shot({ screenshot, screenshotDelayMs }) });
  }

  /** Scroll the content at (x, y): positive `dy` shows what is below (the finger moves up), positive `dx` the right. */
  scroll(x: number, y: number, dx: number, dy: number, opts: ScreenshotAfterOptions = {}): Promise<InputResult> {
    return this.post("scroll", { x, y, dx, dy, ...shot(opts) });
  }

  /** Type into the focused field. Plain ASCII goes in as key presses, anything else (any script, emoji) is pasted. */
  type(text: string, opts: ScreenshotAfterOptions = {}): Promise<InputResult> {
    return this.post("type", { text, ...shot(opts) });
  }

  /**
   * Press keys in order: the phone's buttons (`back`, `home`, `recents`, `power`, `volume_up`), `enter`, `backspace`,
   * `tab`, arrows, letters and digits, and chords (`ctrl+a`, `shift+tab`).
   */
  key(keys: string[], opts: ScreenshotAfterOptions = {}): Promise<InputResult> {
    return this.post("key", { keys, ...shot(opts) });
  }

  back(opts: ScreenshotAfterOptions = {}): Promise<InputResult> {
    return this.key(["back"], opts);
  }

  home(opts: ScreenshotAfterOptions = {}): Promise<InputResult> {
    return this.key(["home"], opts);
  }

  recents(opts: ScreenshotAfterOptions = {}): Promise<InputResult> {
    return this.key(["recents"], opts);
  }

  /** The phone's element tree (backend "android"): role, name, value, bounds and states, in the phone's pixels. */
  uiTree(opts: { maxDepth?: number; interesting?: boolean } = {}): Promise<UITreeResult> {
    return this.post("ui_tree", { ...opts });
  }

  /** Elements matching a selector; `name` also matches an Android resource id (`com.android.settings:id/search`). */
  findElement(selector: ElementSelector, opts: { limit?: number } = {}): Promise<FindElementResult> {
    return this.post("find_element", { selector, ...opts });
  }

  /** Wait on the phone until an element matching the selector shows, or the timeout. */
  waitElement(selector: ElementSelector, opts: { timeoutMs?: number } = {}): Promise<WaitElementResult> {
    return this.post("wait_element", { selector, ...opts });
  }

  /**
   * Act on an element: invoke, select, toggle, expand and focus tap it; set_value and clear type into it;
   * scroll_into_view swipes until it shows. Throws CapsulateError (422) with code not_found or unsupported.
   */
  elementAction(action: ElementAction, selector: ElementSelector, opts: ElementActionOptions = {}): Promise<ElementActionResult> {
    const { window: _window, ...rest } = opts;
    return this.http.post<ElementActionResult>(`/sessions/${enc(this.sessionId)}/element/${enc(action)}`, {
      sessionId: this.sessionId,
      surface: SURFACE,
      selector,
      ...rest,
    });
  }

  /** Find an element (waiting for it up to `waitMs`, default 10 s) and tap its center; returns it. */
  async tapElement(selector: ElementSelector, opts: { waitMs?: number } = {}): Promise<UIElement> {
    const w = await this.waitElement(selector, { timeoutMs: opts.waitMs ?? 10000 });
    if (!w.found || !w.element) {
      throw new Error(`no element on the phone matches ${JSON.stringify(selector)}`);
    }
    await this.tap(w.element.cx, w.element.cy);
    return w.element;
  }

  /** The phone's screen size and the app in front (activeWindow.title is its package). */
  screenInfo(): Promise<ScreenInfoResult> {
    return this.post("screen", {});
  }

  /**
   * Change the phone's screen size (FEAT-59): a preset, or a size of your own. The capsule's screen follows the phone,
   * so the console, live links and screenshots show the new size; it goes dark for a few seconds while it changes and
   * the call returns once it shows the phone again. Apps keep running and the size stays with the capsule.
   *
   *   await phone.setScreen("tablet");
   *   await phone.setScreen({ width: 1080, height: 1920, dpi: 400 });
   */
  setScreen(size: ScreenPreset | ScreenSize): Promise<ScreenSizeResult> {
    return this.post("screen/size", typeof size === "string" ? { preset: size } : { ...size });
  }
}
