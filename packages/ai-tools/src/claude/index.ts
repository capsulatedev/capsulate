// @capsulate/ai-tools/claude: a Capsulate desktop capsule as the computer for Claude's computer use tool.
//
//   import Anthropic from "@anthropic-ai/sdk";
//   import { Capsulate } from "@capsulate/sdk";
//   import { CapsulateComputerToolset } from "@capsulate/ai-tools/claude";
//
//   const capsule = await new Capsulate().capsules.launch({ template: "ubuntu-22.04-desktop", size: "1c2g" });
//   const computer = new CapsulateComputerToolset(capsule, { confirm: myApproval });
//   const runner = new Anthropic().beta.messages.toolRunner({ model: "claude-opus-5-5", tools: [computer], ... });
//
// Needs `@anthropic-ai/sdk` 1.x (an optional peer dependency of this package; install it yourself).

export { CapsulateComputerToolset, type CapsulateComputerToolsetOptions } from "./toolset.js";
export {
  CapsulateComputerTool20251124,
  COMPUTER_20251124_BETA,
  type CapsulateComputerToolOptions,
  type Computer20251124Definition,
} from "./legacy.js";
export {
  CapsuleComputer,
  ComputerActionError,
  CURRENT_IMAGE_LIMITS,
  LEGACY_IMAGE_LIMITS,
  fitScale,
  type CapsuleComputerOptions,
  type ComputerCapsule,
  type ComputerImage,
  type ImageLimits,
  type ScrollDirection,
} from "./computer.js";
export { normalizeChord, normalizeKeyText } from "./keys.js";
