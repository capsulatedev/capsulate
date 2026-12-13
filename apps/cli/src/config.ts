// Persistent CLI config at ~/.capsulate/config.json. Stores the credential
// (API key OR an interactive token + refresh token) and defaults (base URL, team).

import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync, renameSync, rmSync } from "node:fs";

export interface CliConfig {
  apiKey?: string;
  token?: string;
  refreshToken?: string;
  email?: string;
  baseUrl?: string;
  teamId?: string;
  // 12R-14: throttle the update check to once/day + cache the policy so the nudge is instant.
  lastUpdateCheck?: number; // epoch ms
  cachedMinClient?: string;
  cachedLatestClient?: string;
  // BUG-170 (6): a browser sign-in that was started and not approved yet, so the next `cap init` or
  // `cap login --web` waits for the same code instead of printing a new one. Dropped once it is
  // approved or expired.
  pendingLogin?: PendingLogin;
}

export interface PendingLogin {
  baseUrl: string;
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  /** epoch ms */
  expiresAt: number;
  /** seconds between polls */
  interval: number;
}

export const DEFAULT_BASE_URL = "https://api.capsulate.dev";

function configDir(): string {
  return process.env.CAPSULATE_CONFIG_DIR || join(homedir(), ".capsulate");
}

export function configPath(): string {
  return join(configDir(), "config.json");
}

export function loadConfig(): CliConfig {
  const p = configPath();
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, "utf-8")) as CliConfig;
  } catch {
    return {};
  }
}

// The file holds credentials (SEC-41). It is written to a fresh temporary file created 0600 and
// renamed over the old one, so it is never readable by others, not even for a moment and not when
// an older file was 0644. A folder the CLI creates is 0700, and the default ~/.capsulate is
// tightened to 0700 if it already exists; a folder named by CAPSULATE_CONFIG_DIR keeps its mode.
// Modes are a no-op on Windows.
export function saveConfig(cfg: CliConfig): void {
  const dir = configDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!process.env.CAPSULATE_CONFIG_DIR) {
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* ignore */
    }
  }
  const p = configPath();
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    rmSync(tmp, { force: true });
    writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
    try {
      chmodSync(tmp, 0o600);
    } catch {
      /* ignore */
    }
    renameSync(tmp, p);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function clearConfig(): void {
  saveConfig({});
}
