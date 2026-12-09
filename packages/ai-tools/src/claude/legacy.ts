// The earlier computer use tool, `computer_20251124` (beta header `computer-use-2025-11-24`), on a Capsulate desktop
// capsule. Models that take only this form (Opus 4.7, Opus 4.6, Sonnet 4.6), and Amazon Bedrock, use it; on the
// Claude API the current models take the toolset instead (CapsulateComputerToolset).
//
// One tool named "computer" whose action is `input.action`. Answer each call with `toolResult(block)`, which never
// throws: a refusal or a failure comes back as an error result the model reads.

import type { BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta";
import {
  CapsuleComputer,
  ComputerActionError,
  LEGACY_IMAGE_LIMITS,
  type CapsuleComputerOptions,
  type ComputerCapsule,
  type ComputerImage,
} from "./computer.js";

export const COMPUTER_20251124_BETA = "computer-use-2025-11-24";

export interface Computer20251124Definition {
  type: "computer_20251124";
  name: "computer";
  display_width_px: number;
  display_height_px: number;
  enable_zoom?: boolean;
}

export interface CapsulateComputerToolOptions extends CapsuleComputerOptions {
  /** Offer the `zoom` action (off by default in this tool version). */
  enableZoom?: boolean;
}

const UNSUPPORTED: Record<string, string> = {
  triple_click: "triple_click is not supported on this capsule yet. Use double_click, or select with key (ctrl+a, shift+End).",
  left_mouse_down: "left_mouse_down is not supported on this capsule yet. Use left_click_drag to press, move and release.",
  left_mouse_up: "left_mouse_up is not supported on this capsule yet. Use left_click_drag to press, move and release.",
  hold_key: "hold_key is not supported on this capsule yet. Use key for a press or a chord.",
};

export class CapsulateComputerTool20251124 {
  readonly computer: CapsuleComputer;
  private readonly enableZoom: boolean;

  /**
   * @param capsule A desktop capsule, or a `CapsuleComputer` built on one.
   * @param options The driver's options. Screenshots fit `LEGACY_IMAGE_LIMITS` unless you pass `imageLimits`
   *   (Opus 4.7 and later take `CURRENT_IMAGE_LIMITS`).
   */
  constructor(capsule: ComputerCapsule | CapsuleComputer, options: CapsulateComputerToolOptions = {}) {
    const { enableZoom, ...driver } = options;
    this.enableZoom = enableZoom === true;
    if (capsule instanceof CapsuleComputer) {
      if (Object.keys(driver).length > 0) {
        throw new TypeError("Give the driver options to the CapsuleComputer itself, not with it.");
      }
      this.computer = capsule;
    } else {
      this.computer = new CapsuleComputer(capsule, { imageLimits: LEGACY_IMAGE_LIMITS, ...driver });
    }
  }

  /** The `tools[]` entry. Its display size is the screenshot size, so it reads the screen once. */
  async definition(): Promise<Computer20251124Definition> {
    const { width, height } = await this.computer.screenshotSize();
    return {
      type: "computer_20251124",
      name: "computer",
      display_width_px: width,
      display_height_px: height,
      ...(this.enableZoom ? { enable_zoom: true } : {}),
    };
  }

  /** Run one `tool_use` block of this tool and return its `tool_result`. Never throws. */
  async toolResult(toolUse: { id: string; input: unknown }, signal?: AbortSignal): Promise<BetaToolResultBlockParam> {
    try {
      const content = await this.dispatch(toolUse.input, signal);
      return { type: "tool_result", tool_use_id: toolUse.id, content };
    } catch (e) {
      const text =
        e instanceof ComputerActionError
          ? e.message
          : `The capsule action failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 600);
      return { type: "tool_result", tool_use_id: toolUse.id, is_error: true, content: [{ type: "text", text }] };
    }
  }

  private async dispatch(raw: unknown, signal?: AbortSignal): Promise<Exclude<BetaToolResultBlockParam["content"], string | undefined>> {
    const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const action = input.action;
    const c = this.computer;
    const mods = typeof input.text === "string" ? input.text : undefined;
    const ok = [{ type: "text" as const, text: "OK" }];
    switch (action) {
      case "screenshot":
        return [image(await c.screenshot(signal))];
      case "zoom":
        if (!this.enableZoom) throw new ComputerActionError("zoom is not enabled for this tool. Take a screenshot instead.");
        return [image(await c.zoom(input.region, signal))];
      case "left_click":
        await c.click("left", 1, input.coordinate, mods, signal);
        return ok;
      case "right_click":
        await c.click("right", 1, input.coordinate, mods, signal);
        return ok;
      case "middle_click":
        await c.click("middle", 1, input.coordinate, mods, signal);
        return ok;
      case "double_click":
        await c.click("left", 2, input.coordinate, mods, signal);
        return ok;
      case "left_click_drag":
        await c.drag(input.start_coordinate, input.coordinate, mods, signal);
        return ok;
      case "mouse_move":
        await c.mouseMove(input.coordinate, signal);
        return ok;
      case "scroll":
        await c.scroll(input.scroll_direction, input.scroll_amount, input.coordinate, mods, signal);
        return ok;
      case "type":
        await c.type(input.text, signal);
        return ok;
      case "key":
        await c.key(input.text, input.repeat, signal);
        return ok;
      case "cursor_position": {
        const p = await c.cursorPosition(signal);
        return [{ type: "text", text: `X=${p.x},Y=${p.y}` }];
      }
      case "wait":
        await c.wait(input.duration, signal);
        return ok;
      default:
        if (typeof action === "string" && Object.hasOwn(UNSUPPORTED, action)) throw new ComputerActionError(UNSUPPORTED[action]!);
        throw new ComputerActionError(`Unknown action ${JSON.stringify(action)}.`);
    }
  }
}

function image(img: ComputerImage) {
  return { type: "image" as const, source: { type: "base64" as const, media_type: img.mediaType, data: img.data } };
}
