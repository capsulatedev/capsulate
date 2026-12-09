// CapsulateComputerToolset: a Capsulate desktop capsule as the driver of Claude's computer use toolset
// (`computer_toolset_20260801`), on the Anthropic TypeScript SDK's toolset helper. Pass it in `tools` to the SDK's
// tool runner, or answer each call with `toolResult` in a loop you write.
//
// Members the capsule does not do yet (triple_click, left_mouse_down, left_mouse_up, hold_key) are not implemented,
// so the SDK declares them disabled and Claude never calls them.

import {
  BetaAbstractComputerToolset20260801,
  ToolError,
  type BetaComputerCursorPositionResult,
  type BetaComputerToolsetOptions,
  type BetaScreenshotResult,
  type BetaToolsetCallContext,
} from "@anthropic-ai/sdk/helpers/beta/toolsets";
import type {
  BetaComputerDoubleClickInput,
  BetaComputerKeyInput,
  BetaComputerLeftClickDragInput,
  BetaComputerLeftClickInput,
  BetaComputerMiddleClickInput,
  BetaComputerMouseMoveInput,
  BetaComputerRightClickInput,
  BetaComputerScrollInput,
  BetaComputerTypeInput,
  BetaComputerWaitInput,
  BetaComputerZoomInput,
} from "@anthropic-ai/sdk/resources/beta";
import { CapsuleComputer, ComputerActionError, type CapsuleComputerOptions, type ComputerCapsule } from "./computer.js";

export type CapsulateComputerToolsetOptions = BetaComputerToolsetOptions & CapsuleComputerOptions;

export class CapsulateComputerToolset extends BetaAbstractComputerToolset20260801 {
  /** The driver behind the members; use it for the screenshot size or to act outside a run. */
  readonly computer: CapsuleComputer;

  /**
   * @param capsule A desktop capsule (`await cap.capsules.launch({ template: "ubuntu-22.04-desktop" })`), or a
   *   `CapsuleComputer` built on one. The toolset never destroys it: `close()` only stops new calls.
   * @param options The SDK's `configs`, `confirm` and `toolConfigs`, and the driver's own options. The SDK requires
   *   `confirm` because this driver types and presses keys.
   */
  constructor(capsule: ComputerCapsule | CapsuleComputer, options: CapsulateComputerToolsetOptions = {}) {
    const { configs, confirm, toolConfigs, ...driver } = options;
    super({ configs, confirm, toolConfigs });
    if (capsule instanceof CapsuleComputer && Object.keys(driver).length > 0) {
      throw new TypeError("Give the driver options to the CapsuleComputer itself, not with it.");
    }
    this.computer = capsule instanceof CapsuleComputer ? capsule : new CapsuleComputer(capsule, driver);
  }

  protected override async screenshot(ctx: BetaToolsetCallContext): Promise<BetaScreenshotResult> {
    const img = await this.guard(() => this.computer.screenshot(ctx.signal));
    return { data: img.data, mediaType: img.mediaType };
  }

  protected override async zoom(ctx: BetaToolsetCallContext, input: BetaComputerZoomInput): Promise<BetaScreenshotResult> {
    const img = await this.guard(() => this.computer.zoom(input.region, ctx.signal));
    return { data: img.data, mediaType: img.mediaType };
  }

  protected override async left_click(ctx: BetaToolsetCallContext, input: BetaComputerLeftClickInput): Promise<void> {
    await this.guard(() => this.computer.click("left", 1, input.coordinate, input.text, ctx.signal));
  }

  protected override async right_click(ctx: BetaToolsetCallContext, input: BetaComputerRightClickInput): Promise<void> {
    await this.guard(() => this.computer.click("right", 1, input.coordinate, input.text, ctx.signal));
  }

  protected override async middle_click(ctx: BetaToolsetCallContext, input: BetaComputerMiddleClickInput): Promise<void> {
    await this.guard(() => this.computer.click("middle", 1, input.coordinate, input.text, ctx.signal));
  }

  protected override async double_click(ctx: BetaToolsetCallContext, input: BetaComputerDoubleClickInput): Promise<void> {
    await this.guard(() => this.computer.click("left", 2, input.coordinate, input.text, ctx.signal));
  }

  protected override async left_click_drag(ctx: BetaToolsetCallContext, input: BetaComputerLeftClickDragInput): Promise<void> {
    await this.guard(() => this.computer.drag(input.start_coordinate, input.coordinate, input.text, ctx.signal));
  }

  protected override async mouse_move(ctx: BetaToolsetCallContext, input: BetaComputerMouseMoveInput): Promise<void> {
    await this.guard(() => this.computer.mouseMove(input.coordinate, ctx.signal));
  }

  protected override async cursor_position(ctx: BetaToolsetCallContext): Promise<BetaComputerCursorPositionResult> {
    return this.guard(() => this.computer.cursorPosition(ctx.signal));
  }

  protected override async scroll(ctx: BetaToolsetCallContext, input: BetaComputerScrollInput): Promise<void> {
    await this.guard(() => this.computer.scroll(input.scroll_direction, input.scroll_amount, input.coordinate, input.text, ctx.signal));
  }

  /** The `type` member (the SDK names it `type_`). */
  protected override async type_(ctx: BetaToolsetCallContext, input: BetaComputerTypeInput): Promise<void> {
    await this.guard(() => this.computer.type(input.text, ctx.signal));
  }

  protected override async key(ctx: BetaToolsetCallContext, input: BetaComputerKeyInput): Promise<void> {
    await this.guard(() => this.computer.key(input.text, input.repeat, ctx.signal));
  }

  protected override async wait(ctx: BetaToolsetCallContext, input: BetaComputerWaitInput): Promise<void> {
    await this.guard(() => this.computer.wait(input.duration, ctx.signal));
  }

  /** A refusal or a capsule failure reaches the model as an error result it can read and correct. */
  private async guard<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (e) {
      if (e instanceof ComputerActionError) throw new ToolError(e.message);
      if (e instanceof ToolError) throw e;
      // Anything else (a bug, a dropped connection) still answers the call, in our own words: the SDK would pass a
      // raw message, which can carry local paths, straight to the model.
      const detail = e instanceof Error ? e.message : String(e);
      throw new ToolError(`The capsule action failed: ${detail}`.slice(0, 600));
    }
  }
}
