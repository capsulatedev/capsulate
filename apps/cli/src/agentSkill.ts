// FEAT-42: the Capsulate skill for coding agents (Agent Skills format: a folder with a SKILL.md), which `cap init`
// offers to install so Claude Code, Codex and other agents know how to use capsules through this CLI. Not to be
// confused with Capsulate's own skills (`cap skill`), which are jobs a capsule learned.
//
// The skill ships in the package (skills/capsulate/SKILL.md). It is written, after the person says yes, into:
//   ~/.claude/skills/capsulate/  when ~/.claude exists (Claude Code's user skills)
//   ~/.agents/skills/capsulate/  always (the shared folder; Codex reads its user skills there)
//   <dir>/capsulate/             for each --skills-dir <dir>
// Nothing else on the machine is read or changed.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SKILL_NAME = "capsulate";

/** Where the bundled SKILL.md is: apps/cli/skills/capsulate, next to dist/ in the published package. */
export function bundledSkillPath(): string {
  const here = dirname(fileURLToPath(import.meta.url)); // dist/ (or dist/commands/ when bundled there)
  for (const up of ["..", "../.."]) {
    const p = resolve(here, up, "skills", SKILL_NAME, "SKILL.md");
    if (existsSync(p)) return p;
  }
  throw new Error("The Capsulate skill is missing from this install of the CLI (skills/capsulate/SKILL.md).");
}

export function readBundledSkill(): string {
  return readFileSync(bundledSkillPath(), "utf-8");
}

export interface SkillTarget {
  /** Who reads this folder, for the question and the summary. */
  agent: string;
  /** The skill's folder, e.g. ~/.claude/skills/capsulate. */
  dir: string;
  /** dir/SKILL.md */
  file: string;
}

function target(agent: string, skillsDir: string): SkillTarget {
  const dir = join(skillsDir, SKILL_NAME);
  return { agent, dir, file: join(dir, "SKILL.md") };
}

/** The folders the skill goes into on this machine (see the header), without duplicates. */
export function skillTargets(home: string, exists: (p: string) => boolean, extraDirs: string[] = []): SkillTarget[] {
  const out: SkillTarget[] = [];
  if (exists(join(home, ".claude"))) out.push(target("Claude Code", join(home, ".claude", "skills")));
  out.push(target("Codex and other agents that read ~/.agents/skills", join(home, ".agents", "skills")));
  for (const d of extraDirs) out.push(target("--skills-dir", resolve(d)));
  const seen = new Set<string>();
  return out.filter((t) => (seen.has(t.file) ? false : (seen.add(t.file), true)));
}

/** The file system calls the installer makes; tests pass a fake. */
export interface SkillFs {
  exists(p: string): boolean;
  read(p: string): string;
  mkdirp(p: string): void;
  write(p: string, content: string): void;
}

export const realSkillFs: SkillFs = {
  exists: (p) => existsSync(p),
  read: (p) => readFileSync(p, "utf-8"),
  mkdirp: (p) => {
    mkdirSync(p, { recursive: true });
  },
  write: (p, content) => writeFileSync(p, content, { encoding: "utf-8", mode: 0o644 }),
};

/** new: nothing there yet; same: this exact skill is installed; different: another SKILL.md is there (older or edited). */
export type SkillState = "new" | "same" | "different";

export function skillState(t: SkillTarget, content: string, fs: SkillFs): SkillState {
  if (!fs.exists(t.file)) return "new";
  try {
    return fs.read(t.file) === content ? "same" : "different";
  } catch {
    return "different";
  }
}

/** Write the skill into one target. Returns what was there before. */
export function installSkill(t: SkillTarget, content: string, fs: SkillFs): SkillState {
  const before = skillState(t, content, fs);
  if (before === "same") return before;
  fs.mkdirp(t.dir);
  fs.write(t.file, content);
  return before;
}
