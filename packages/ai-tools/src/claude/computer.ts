// CapsuleComputer: the members of Claude's computer use tool, carried out on a Capsulate desktop capsule.
//
// It owns the two things every driver of that tool has to get right:
//   - Coordinates. Claude points in the pixel space of the screenshots it was given. Screenshots are sized to fit the
//     model's image limits (the API rejects a bigger one), so a large display is shrunk and every point is mapped back
//     to display pixels before the capsule acts on it. A point outside the screenshot is refused, never moved.
//   - Refusals. A member the capsule cannot do as asked (a modifier held during a click, a triple click, holding a
//     key down) throws ComputerActionError with a sentence the model can act on, instead of doing something else.
//
// It needs nothing from the Anthropic SDK: CapsulateComputerToolset (toolset.ts) and the computer_20251124 helper
// (legacy.ts) both call it.

import type { Capsule, CapsulateError, ScreenshotOptions, ScreenshotResult } from "@capsulate/sdk";
import { KeyNameError, normalizeKeyText, normalizeModifiers } from "./keys.js";

/** The capsule methods the driver uses. A `Capsule` from `@capsulate/sdk` has all of them. */
export type ComputerCapsule = Pick<
  Capsule,
  "id" | "screenshot" | "screenInfo" | "click" | "move" | "scroll" | "drag" | "type" | "key"
> &
  Partial<Pick<Capsule, "waitForHandback" | "data">>;

/** An image for the model: base64 bytes and their media type. */
export interface ComputerImage {
  data: string;
  mediaType: "image/png" | "image/jpeg";
  width: number;
  height: number;
}

/** Image limits of Claude Opus 4.7 and later, which covers every model that takes `computer_toolset_20260801`. */
export const CURRENT_IMAGE_LIMITS = { maxLongEdge: 2576, maxVisualTokens: 4784 } as const;
/** Image limits of the models before Opus 4.7 (Sonnet 4.6, Opus 4.6, Haiku 4.5) on `computer_20251124`. */
export const LEGACY_IMAGE_LIMITS = { maxLongEdge: 1568, maxPixels: 1_150_000 } as const;

export interface ImageLimits {
  /** The longest edge of a screenshot, in pixels. */
  maxLongEdge: number;
  /** At most this many pixels in a screenshot. */
  maxPixels?: number;
  /** At most this many visual tokens, `ceil(w / 28) * ceil(h / 28)`. */
  maxVisualTokens?: number;
}

export interface CapsuleComputerOptions {
  /** What a screenshot must fit. Default `CURRENT_IMAGE_LIMITS`; pass `LEGACY_IMAGE_LIMITS` for older models, or a
   *  smaller `maxLongEdge` for cheaper turns. */
  imageLimits?: ImageLimits;
  /** `jpeg` sends fewer bytes; `png` (the default) is exact. */
  format?: "png" | "jpeg";
  /** JPEG quality, 1 to 100 (the capsule's default is 75). */
  quality?: number;
  /** The longest `wait` honoured, in seconds (default 30). A longer one is refused. */
  maxWaitSeconds?: number;
  /** The largest `scroll_amount` honoured (default 30 wheel clicks). */
  maxScrollAmount?: number;
  /** The largest `repeat` of a `key` honoured (default 100, the tool's own limit). */
  maxKeyRepeat?: number;
  /** The most key presses one `key` call may send, chords times repeat (default 200). */
  maxKeyPresses?: number;
  /**
   * The capsule's desktop. Windows capsules cannot scroll sideways yet, so the driver refuses that there instead of
   * reporting a scroll that did not move. Default: read from the capsule's template id.
   */
  os?: "linux" | "windows";
  /**
   * When a person holds the capsule's screen (they took it in the live console), the capsule refuses AI input.
   * With a value above 0 the driver waits up to this long for them to hand it back, then tries once more.
   * Default 0: the model is told a person is driving and can take a screenshot to see when they are done.
   */
  waitForHandbackMs?: number;
}

/** A member could not run as asked. The message is written for the model, which reads it in an error result. */
export class ComputerActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComputerActionError";
  }
}

type Point = readonly [number, number];
export type ScrollDirection = "up" | "down" | "left" | "right";

interface Geometry {
  displayW: number;
  displayH: number;
  /** The scale asked of the capsule for a full screenshot (1 when none). */
  scale: number;
  shotW: number;
  shotH: number;
}

type Signal = AbortSignal | null | undefined;

const TYPE_CHUNK_BYTES = 8192; // the capsule's limit per type request (UTF-8 bytes)
const KEY_TOKENS_PER_REQUEST = 16; // the capsule's limit per key request
const MIN_SCALE = 0.1; // the capsule shrinks to no less than a tenth

/** The scale that makes a `w` by `h` screen fit `limits`, rounded the way the capsule rounds the image size. */
export function fitScale(w: number, h: number, limits: ImageLimits): number {
  const size = (s: number) => [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))] as const;
  const fits = (s: number) => {
    const [iw, ih] = size(s);
    if (Math.max(iw, ih) > limits.maxLongEdge) return false;
    if (limits.maxPixels != null && iw * ih > limits.maxPixels) return false;
    if (limits.maxVisualTokens != null && Math.ceil(iw / 28) * Math.ceil(ih / 28) > limits.maxVisualTokens) return false;
    return true;
  };
  let s = Math.min(1, limits.maxLongEdge / Math.max(w, h));
  if (limits.maxPixels != null) s = Math.min(s, Math.sqrt(limits.maxPixels / (w * h)));
  if (limits.maxVisualTokens != null) s = Math.min(s, Math.sqrt((limits.maxVisualTokens * 28 * 28) / (w * h)));
  s = Math.floor(s * 10_000) / 10_000;
  while (s > MIN_SCALE && !fits(s)) s = Math.round((s - 0.0001) * 10_000) / 10_000;
  s = Math.max(MIN_SCALE, s);
  if (!fits(s)) {
    throw new ComputerActionError(
      `The ${w}x${h} screen does not fit the model's image limits even at a tenth of its size. Lower the capsule's resolution.`,
    );
  }
  return s;
}

/** Split text into pieces of at most `maxBytes` UTF-8 bytes, never inside a character. */
export function chunkUtf8(text: string, maxBytes: number): string[] {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const n = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (bytes + n > maxBytes && cur !== "") {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  if (cur !== "") out.push(cur);
  return out;
}

/** The SDK's CapsulateError or a subclass (CapsulateAuthError), without depending on one copy of the SDK. */
function isCapsulateError(e: unknown): e is CapsulateError {
  return e instanceof Error && e.name.startsWith("Capsulate") && typeof (e as { status?: unknown }).status === "number";
}

function isHumanInControl(e: unknown): boolean {
  return isCapsulateError(e) && (e as CapsulateError).isHumanInControl === true;
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ComputerActionError("The wait was cancelled."));
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new ComputerActionError("The wait was cancelled."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class CapsuleComputer {
  readonly capsule: ComputerCapsule;
  private readonly opts: Required<Omit<CapsuleComputerOptions, "quality" | "os">> & { quality?: number };
  private readonly windows: boolean;
  private geo: Geometry | undefined;

  constructor(capsule: ComputerCapsule, options: CapsuleComputerOptions = {}) {
    this.capsule = capsule;
    this.opts = {
      imageLimits: options.imageLimits ?? CURRENT_IMAGE_LIMITS,
      format: options.format ?? "png",
      quality: options.quality,
      maxWaitSeconds: options.maxWaitSeconds ?? 30,
      maxScrollAmount: options.maxScrollAmount ?? 30,
      maxKeyRepeat: options.maxKeyRepeat ?? 100,
      maxKeyPresses: options.maxKeyPresses ?? 200,
      waitForHandbackMs: options.waitForHandbackMs ?? 0,
    };
    const template = typeof capsule.data?.templateId === "string" ? capsule.data.templateId : "";
    this.windows = options.os ? options.os === "windows" : /windows/i.test(template);
  }

  /** The size of every full screenshot, in pixels: the space Claude's coordinates are in. */
  async screenshotSize(signal?: Signal): Promise<{ width: number; height: number }> {
    const g = await this.geometry(false, signal);
    return { width: g.shotW, height: g.shotH };
  }

  // ---- members ----

  /** The whole screen, sized to fit the model's image limits. */
  async screenshot(signal?: Signal): Promise<ComputerImage> {
    let g = await this.geometry(false, signal);
    let shot = await this.capture(this.shotOptions(g.scale), signal);
    if (!this.matches(shot, g)) {
      // The display changed size since the last look (a resized console, a new resolution): measure it again.
      g = await this.geometry(true, signal);
      shot = await this.capture(this.shotOptions(g.scale), signal);
      if (!this.matches(shot, g)) {
        this.geo = undefined;
        throw new ComputerActionError("The screen is changing size. Wait a moment and take the screenshot again.");
      }
    }
    return this.image(shot, g.shotW, g.shotH);
  }

  /** A region of the screen at full resolution, shrunk only to fit the size of a full screenshot. */
  async zoom(region: unknown, signal?: Signal): Promise<ComputerImage> {
    const g = await this.geometry(false, signal);
    if (!Array.isArray(region) || region.length !== 4 || !region.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new ComputerActionError("zoom needs region as [x0, y0, x1, y1] in screenshot pixels.");
    }
    const [x0, y0, x1, y1] = region as [number, number, number, number];
    if (x0 < 0 || y0 < 0 || x1 > g.shotW || y1 > g.shotH || x0 >= x1 || y0 >= y1) {
      throw new ComputerActionError(
        `The region [${x0}, ${y0}, ${x1}, ${y1}] is not inside the ${g.shotW}x${g.shotH} screenshot ` +
          `(it needs x0 < x1 and y0 < y1).`,
      );
    }
    const dx0 = Math.floor((x0 * g.displayW) / g.shotW);
    const dy0 = Math.floor((y0 * g.displayH) / g.shotH);
    const dx1 = Math.min(g.displayW, Math.ceil((x1 * g.displayW) / g.shotW));
    const dy1 = Math.min(g.displayH, Math.ceil((y1 * g.displayH) / g.shotH));
    const w = Math.max(1, dx1 - dx0);
    const h = Math.max(1, dy1 - dy0);
    const fit = Math.min(1, g.shotW / w, g.shotH / h);
    const scale = fit >= 1 ? 1 : Math.max(MIN_SCALE, Math.floor(fit * 10_000) / 10_000);
    const shot = await this.capture({ ...this.shotOptions(scale), x: dx0, y: dy0, w, h }, signal);
    return this.image(shot, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  }

  /** Click a mouse button once or twice, at a point or where the cursor is. */
  async click(
    button: "left" | "right" | "middle",
    count: 1 | 2,
    coordinate?: unknown,
    modifiers?: string | null,
    signal?: Signal,
  ): Promise<void> {
    this.refuseModifiers(modifiers, count === 2 ? "double_click" : `${button}_click`);
    const [x, y] = coordinate == null ? await this.cursor(signal) : await this.toDisplay(coordinate, "coordinate", signal);
    await this.act(() => this.capsule.click(x, y, { button, count }), signal);
  }

  /** Press the left button at `start`, move to `end`, release. */
  async drag(start: unknown, end: unknown, modifiers?: string | null, signal?: Signal): Promise<void> {
    this.refuseModifiers(modifiers, "left_click_drag");
    const [x1, y1] = await this.toDisplay(start, "start_coordinate", signal);
    const [x2, y2] = await this.toDisplay(end, "coordinate", signal);
    await this.act(() => this.capsule.drag(x1, y1, x2, y2, "left"), signal);
  }

  async mouseMove(coordinate: unknown, signal?: Signal): Promise<void> {
    const [x, y] = await this.toDisplay(coordinate, "coordinate", signal);
    await this.act(() => this.capsule.move(x, y), signal);
  }

  /** Scroll by wheel clicks, at a point or where the cursor is. */
  async scroll(direction: unknown, amount: unknown, coordinate?: unknown, modifiers?: string | null, signal?: Signal): Promise<void> {
    this.refuseModifiers(modifiers, "scroll");
    const max = this.opts.maxScrollAmount;
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1 || amount > max) {
      throw new ComputerActionError(`scroll_amount must be a whole number of wheel clicks from 1 to ${max}.`);
    }
    const d: Record<string, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
    const step = typeof direction === "string" ? d[direction] : undefined;
    if (!step) throw new ComputerActionError('scroll_direction must be "up", "down", "left" or "right".');
    if (this.windows && step[0] !== 0) {
      throw new ComputerActionError(
        "Scrolling left or right is not supported on Windows capsules yet. Scroll up or down, press Left or Right, " +
          "or drag the horizontal scroll bar.",
      );
    }
    const [x, y] = coordinate == null ? await this.cursor(signal) : await this.toDisplay(coordinate, "coordinate", signal);
    await this.act(() => this.capsule.scroll(x, y, step[0] * amount, step[1] * amount), signal);
  }

  /** Type literal text at the keyboard focus. Long text goes in pieces the capsule accepts. */
  async type(text: unknown, signal?: Signal): Promise<void> {
    if (typeof text !== "string") throw new ComputerActionError("type needs text, the string to type.");
    for (const piece of chunkUtf8(text, TYPE_CHUNK_BYTES)) {
      await this.act(() => this.capsule.type(piece), signal);
    }
  }

  /** Press a key or chord (xdotool syntax), `repeat` times. */
  async key(text: unknown, repeat: unknown = 1, signal?: Signal): Promise<void> {
    if (typeof text !== "string") throw new ComputerActionError('key needs text, a key or chord such as "Return" or "ctrl+s".');
    const max = this.opts.maxKeyRepeat;
    const times = repeat == null ? 1 : repeat;
    if (typeof times !== "number" || !Number.isInteger(times) || times < 1 || times > max) {
      throw new ComputerActionError(`repeat must be a whole number from 1 to ${max}.`);
    }
    let tokens: string[];
    try {
      tokens = normalizeKeyText(text);
    } catch (e) {
      if (e instanceof KeyNameError) throw new ComputerActionError(e.message);
      throw e;
    }
    const presses = tokens.length * times;
    if (presses > this.opts.maxKeyPresses) {
      throw new ComputerActionError(
        `That is ${presses} key presses in one call; send at most ${this.opts.maxKeyPresses}, or use type for text.`,
      );
    }
    const all: string[] = [];
    for (let i = 0; i < times; i++) all.push(...tokens);
    for (let i = 0; i < all.length; i += KEY_TOKENS_PER_REQUEST) {
      const batch = all.slice(i, i + KEY_TOKENS_PER_REQUEST);
      await this.act(() => this.capsule.key(batch), signal);
    }
  }

  /** Where the cursor is, in screenshot pixels. */
  async cursorPosition(signal?: Signal): Promise<{ x: number; y: number }> {
    const [x, y] = await this.cursor(signal);
    const g = await this.geometry(false, signal);
    return {
      x: Math.min(g.shotW - 1, Math.floor((x * g.shotW) / g.displayW)),
      y: Math.min(g.shotH - 1, Math.floor((y * g.shotH) / g.displayH)),
    };
  }

  /** Pause, up to `maxWaitSeconds`. */
  async wait(duration: unknown, signal?: Signal): Promise<void> {
    const max = this.opts.maxWaitSeconds;
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0 || duration > max) {
      throw new ComputerActionError(`duration must be from 0 to ${max} seconds. Wait again if you need longer.`);
    }
    await sleep(duration * 1000, signal);
  }

  // ---- internals ----

  private async geometry(refresh = false, signal?: Signal): Promise<Geometry> {
    if (this.geo && !refresh) return this.geo;
    const info = await this.act(() => this.capsule.screenInfo(), signal);
    return this.measure(Number(info.width), Number(info.height));
  }

  /** Size every full screenshot for a display of `width` by `height`. */
  private measure(width: number, height: number): Geometry {
    const displayW = Math.round(width);
    const displayH = Math.round(height);
    if (!(displayW > 0 && displayH > 0)) {
      throw new ComputerActionError("The capsule has no screen. Computer use needs a desktop template, such as ubuntu-22.04-desktop.");
    }
    const scale = fitScale(displayW, displayH, this.opts.imageLimits);
    this.geo = {
      displayW,
      displayH,
      scale,
      shotW: Math.max(1, Math.round(displayW * scale)),
      shotH: Math.max(1, Math.round(displayH * scale)),
    };
    return this.geo;
  }

  private shotOptions(scale: number): ScreenshotOptions {
    const o: ScreenshotOptions = {};
    if (this.opts.format === "jpeg") {
      o.format = "jpeg";
      if (this.opts.quality != null) o.quality = this.opts.quality;
    }
    if (scale < 1) o.scale = scale;
    return o;
  }

  private capture(opts: ScreenshotOptions, signal?: Signal): Promise<ScreenshotResult> {
    // The capsule answers a bare request with a PNG of the whole screen; options only when there are any.
    return this.act(() => (Object.keys(opts).length ? this.capsule.screenshot(opts) : this.capsule.screenshot()), signal);
  }

  /** Whether a full screenshot came back the size the geometry expects (a capsule that reports no size matches). */
  private matches(shot: ScreenshotResult, g: Geometry): boolean {
    return shot.width == null || shot.height == null || (shot.width === g.shotW && shot.height === g.shotH);
  }

  private image(shot: ScreenshotResult, width: number, height: number): ComputerImage {
    if (typeof shot.imageB64 !== "string" || shot.imageB64 === "") {
      throw new ComputerActionError("The capsule returned no image. Take the screenshot again.");
    }
    const jpeg = shot.format === "jpeg" || (shot.format == null && this.opts.format === "jpeg");
    return {
      data: shot.imageB64,
      mediaType: jpeg ? "image/jpeg" : "image/png",
      width: shot.width ?? width,
      height: shot.height ?? height,
    };
  }

  /** A point Claude sent, in screenshot pixels, to display pixels. Refuses a point outside the screenshot. */
  private async toDisplay(value: unknown, field: string, signal?: Signal): Promise<[number, number]> {
    // The geometry of the last screenshot: that is the image Claude pointed at.
    const g = await this.geometry(false, signal);
    if (!Array.isArray(value) || value.length !== 2 || !value.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new ComputerActionError(`${field} must be [x, y] in screenshot pixels.`);
    }
    const [x, y] = value as unknown as Point;
    if (x < 0 || y < 0 || x >= g.shotW || y >= g.shotH) {
      throw new ComputerActionError(`[${x}, ${y}] is outside the ${g.shotW}x${g.shotH} screenshot.`);
    }
    return [Math.floor((x * g.displayW) / g.shotW), Math.floor((y * g.displayH) / g.shotH)];
  }

  private async cursor(signal?: Signal): Promise<[number, number]> {
    const info = await this.act(() => this.capsule.screenInfo(), signal);
    const w = Math.round(Number(info.width));
    const h = Math.round(Number(info.height));
    if (this.geo && w > 0 && h > 0 && (w !== this.geo.displayW || h !== this.geo.displayH)) {
      // The display changed size: the next screenshot and every point after it use the new size.
      this.geo = this.measure(w, h);
    }
    const c = info.cursor;
    if (!c || typeof c.x !== "number" || typeof c.y !== "number") {
      throw new ComputerActionError("The capsule did not report the cursor position. Send a coordinate instead.");
    }
    return [c.x, c.y];
  }

  private refuseModifiers(modifiers: string | null | undefined, member: string): void {
    let held: string[];
    try {
      held = normalizeModifiers(modifiers);
    } catch (e) {
      if (e instanceof KeyNameError) throw new ComputerActionError(e.message);
      throw e;
    }
    if (held.length > 0) {
      throw new ComputerActionError(
        `Holding ${held.join("+")} during ${member} is not supported on this capsule yet. Send the same ${member} ` +
          `without text, and use key for shortcuts (for example ctrl+a to select all, shift+End to extend a selection).`,
      );
    }
  }

  /** Run one capsule call; turn its failure into a sentence the model can use. */
  private async act<T>(call: () => Promise<T>, signal?: Signal): Promise<T> {
    if (signal?.aborted) throw new ComputerActionError("The action was cancelled.");
    try {
      return await call();
    } catch (e) {
      if (isHumanInControl(e) && this.opts.waitForHandbackMs > 0 && this.capsule.waitForHandback) {
        let handedBack = false;
        try {
          const back = await this.capsule.waitForHandback({ timeoutMs: this.opts.waitForHandbackMs, signal: signal ?? undefined });
          handedBack = back.handedBack;
        } catch {
          // A failed or cancelled wait leaves the first answer standing: a person is driving.
        }
        if (handedBack && !signal?.aborted) {
          try {
            return await call();
          } catch (again) {
            throw this.explain(again);
          }
        }
      }
      throw this.explain(e);
    }
  }

  private explain(e: unknown): Error {
    if (e instanceof ComputerActionError) return e;
    if (isHumanInControl(e)) {
      return new ComputerActionError(
        "A person is driving this capsule's screen right now, so the action was not run. Take a screenshot to " +
          "follow what they do, and try again once they hand the screen back.",
      );
    }
    if (isCapsulateError(e)) {
      const err = e as CapsulateError;
      if (err.status === 409) {
        return new ComputerActionError(
          `The capsule refused the action (409): ${err.message}`.slice(0, 600) +
            " Computer use needs an active desktop capsule.",
        );
      }
      return new ComputerActionError(`The capsule could not do it (${err.status || "network"}): ${err.message}`.slice(0, 600));
    }
    return e instanceof Error ? e : new Error(String(e));
  }
}
