// FEAT-48: `--env-file <path>` on `cap launch` and `cap capsule create`. The same .env rules as the dashboard's
// import (apps/frontend/src/features/launch/dotenv.ts): KEY=value lines, blank lines and # comments skipped, an
// optional `export `, single quotes as written, double quotes with \n \r \t \" \\ escapes (both may span lines), an
// unquoted value ends at a ` #` comment, nothing expanded, the last value of a repeated key wins. Unlike the
// dashboard, a line the API would refuse is an error here (a script should not launch with half its variables);
// the error names the file and line, never the line's text, since a .env line can hold a secret.

import { readFileSync } from "node:fs";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };

export function parseDotenv(text: string, source = ".env"): Record<string, string> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const out: Record<string, string> = {};
  const fail = (line: number, why: string) => {
    throw new Error(`${source} line ${line}: ${why}`);
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    let line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    if (/^export\s/.test(line)) line = line.replace(/^export\s+/, "");
    const eq = line.indexOf("=");
    if (eq < 0) fail(lineNo, "expected KEY=value");
    const key = line.slice(0, eq).trim();
    if (!ENV_NAME.test(key)) fail(lineNo, "the name must be letters, digits and _, not starting with a digit");
    let rest = line.slice(eq + 1).replace(/^[ \t]+/, "");

    let value: string;
    const quote = rest[0];
    if (quote === '"' || quote === "'") {
      let body = rest.slice(1);
      let j = i;
      let close = findClose(body, quote);
      while (close < 0 && j + 1 < lines.length) {
        j++;
        body += "\n" + lines[j];
        close = findClose(body, quote);
      }
      if (close < 0) fail(lineNo, `the ${quote === '"' ? "double" : "single"} quote is never closed`);
      const raw = body.slice(0, close);
      value = quote === '"' ? raw.replace(/\\([nrt"\\])/g, (_, c: string) => ESCAPES[c]) : raw;
      i = j;
    } else {
      const hash = rest.search(/\s#/);
      if (hash >= 0) rest = rest.slice(0, hash);
      value = rest.trim();
    }
    delete out[key];
    out[key] = value;
  }
  return out;
}

function findClose(body: string, quote: string): number {
  for (let k = 0; k < body.length; k++) {
    if (quote === '"' && body[k] === "\\") {
      k++;
      continue;
    }
    if (body[k] === quote) return k;
  }
  return -1;
}

/**
 * The launch's env from --env-file (in order) and --env (wins over the files), or undefined when neither is given.
 * `read` is the file reader (a seam for tests).
 */
export function envFromFlags(
  files: string[] | undefined,
  pairs: Record<string, string> | undefined,
  read: (path: string) => string = (p) => readFileSync(p, "utf8"),
): Record<string, string> | undefined {
  if (!files?.length && !pairs) return undefined;
  const env: Record<string, string> = {};
  for (const f of files ?? []) {
    let text: string;
    try {
      text = read(f);
    } catch (e: any) {
      throw new Error(`Cannot read --env-file ${f}: ${e?.code === "ENOENT" ? "no such file" : e?.message ?? e}`);
    }
    Object.assign(env, parseDotenv(text, f));
  }
  Object.assign(env, pairs ?? {});
  return env;
}
