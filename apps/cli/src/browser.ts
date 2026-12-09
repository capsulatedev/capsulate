// Best-effort "open this URL in the user's default browser". No dependency: we spawn
// the platform opener detached and never fail the command if it is missing (headless
// boxes, containers) - the caller always prints the URL too.
//
// The URL comes from the API (the sign-in page of `cap login`, the console link of `cap live`),
// that is from whichever server --base-url, CAPSULATE_BASE_URL or the config names. So it is
// opened only when it is a plain http(s) link: a file:, smb:, ms-msdt: or search-ms: link would
// start a local program or a protocol handler instead of a browser. On Windows it never passes
// through cmd.exe (`cmd /c start "" <url>` read & | ^ ( ) < > and %NAME% in the link as shell
// syntax, so a link could run a command or put an environment variable into the address):
// rundll32's FileProtocolHandler gets the link as one string and starts the default browser.

import { spawn as nodeSpawn } from "node:child_process";

/** The part of a child process openUrl uses. */
export interface Opened {
  on(event: "error", listener: (err: Error) => void): unknown;
  unref(): void;
}

/** child_process.spawn as openUrl calls it; tests pass a fake. */
export type Spawner = (command: string, args: string[], options: { detached: boolean; stdio: "ignore" }) => Opened;

export interface OpenUrlDeps {
  platform?: NodeJS.Platform;
  spawn?: Spawner;
}

/** The link as the opener gets it, or null when it is not a plain http(s) link. */
export function safeWebUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  // The parser encodes spaces and quotes in the path and query but keeps a quote in a host name.
  if (/[\s"]/.test(u.href)) return null;
  return u.href;
}

export function openUrl(url: string, deps: OpenUrlDeps = {}): boolean {
  const href = safeWebUrl(url);
  if (!href) return false;
  const platform = deps.platform ?? process.platform;
  const spawn: Spawner = deps.spawn ?? ((command, args, options) => nodeSpawn(command, args, options));
  const [cmd, args]: [string, string[]] =
    platform === "win32"
      ? ["rundll32.exe", ["url.dll,FileProtocolHandler", href]]
      : platform === "darwin"
        ? ["open", [href]]
        : ["xdg-open", [href]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    // A missing opener surfaces as an async 'error' event; swallow it so it can't crash us.
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}
