// The transport layer: a tiny fetch wrapper that attaches Capsulate auth, parses
// JSON, and turns non-2xx responses into CapsulateError. Uses the global `fetch`
// (Node 18+ and all browsers) so the SDK has zero runtime dependencies.

import { CapsulateError, CapsulateAuthError } from "./errors.js";

export interface HttpConfig {
  /** Base origin, e.g. "https://api.capsulate.dev". The "/api/v1" prefix is added automatically. */
  baseUrl: string;
  /** A cap_live_ API key (agent / CI / MCP auth). */
  apiKey?: string;
  /** A Keycloak access token (interactive auth — equivalent to a dashboard login). */
  token?: string;
  /** Per-request timeout in ms (default 120 s). A call that asks the server to wait longer (an exec with a longer
   *  `timeoutSec`) waits as long as it asked for, even past this. */
  timeoutMs?: number;
  /** Optional fetch override (testing). */
  fetch?: typeof fetch;
  /** Optional extra headers on every request. */
  headers?: Record<string, string>;
  /** Optional User-Agent suffix (e.g. "cap-cli/0.1.0"). */
  userAgent?: string;
  /** Allow a plain http:// base URL on a host that is not loopback (see checkBaseUrl). */
  allowInsecureBaseUrl?: boolean;
}

/**
 * True for the loopback hosts a plain http:// base URL may use: localhost, 127.0.0.0/8 and ::1.
 */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/**
 * Credentials go only to an https:// origin (SEC-41). Plain http:// is accepted for a loopback
 * host (local development and tests), or anywhere when the caller opts in with
 * `allowInsecureBaseUrl` or CAPSULATE_ALLOW_INSECURE_BASE_URL=1. Throws before anything is sent.
 */
export function checkBaseUrl(baseUrl: string, allowInsecure = false): void {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    throw new Error(`Invalid Capsulate base URL "${baseUrl}": expected an origin like https://api.capsulate.dev.`);
  }
  if (u.protocol === "https:") return;
  if (u.protocol === "http:" && (allowInsecure || isLoopbackHost(u.hostname))) return;
  if (u.protocol === "http:") {
    throw new Error(
      `Refusing to send Capsulate credentials over plain http to ${u.host}. Use https://, ` +
        `or set CAPSULATE_ALLOW_INSECURE_BASE_URL=1 if you really mean it.`,
    );
  }
  throw new Error(`Invalid Capsulate base URL "${baseUrl}": the scheme must be https:.`);
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** Override the default Accept / parsing for binary responses. */
  raw?: boolean;
  signal?: AbortSignal;
  /** Extra headers for this request (e.g. an Idempotency-Key). */
  headers?: Record<string, string>;
  /** Wait at least this long (ms) for this request, even when the client's `timeoutMs` is shorter: for a call the
   *  server itself may hold for minutes (an exec with a long `timeoutSec`, BUG-127). Never shortens the client's. */
  minTimeoutMs?: number;
}

/** The client's request timeout when none is set. */
export const DEFAULT_TIMEOUT_MS = 120_000;

/** A response's Retry-After in seconds, when it gives one as a number (the HTTP-date form is not used by the API). */
function retryAfter(res: Response): number | undefined {
  const v = res.headers?.get?.("retry-after");
  if (v == null || !/^\s*\d+(\.\d+)?\s*$/.test(v)) return undefined;
  return Number(v);
}

export class Http {
  private readonly cfg: HttpConfig;
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(cfg: HttpConfig) {
    if (!cfg.apiKey && !cfg.token) {
      throw new CapsulateAuthError();
    }
    checkBaseUrl(cfg.baseUrl, cfg.allowInsecureBaseUrl);
    this.cfg = cfg;
    this.base = cfg.baseUrl.replace(/\/+$/, "") + "/api/v1";
    const f = cfg.fetch ?? globalThis.fetch;
    if (!f) {
      throw new Error(
        "No global fetch available. Use Node 18+ or pass a fetch implementation to the Capsulate client.",
      );
    }
    this.doFetch = f.bind(globalThis);
  }

  private authHeader(): Record<string, string> {
    if (this.cfg.apiKey) return { Authorization: `Bearer ${this.cfg.apiKey}` };
    if (this.cfg.token) return { Authorization: `Bearer ${this.cfg.token}` };
    return {};
  }

  private url(path: string, query?: RequestOptions["query"]): string {
    const u = new URL(this.base + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
      }
    }
    return u.toString();
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    // An id of "." or ".." survives encodeURIComponent, and the URL parser resolves it (and its
    // %2e spellings) as a dot segment: snapshots.delete(id, "..") would become DELETE /sessions/{id}/,
    // the route that destroys the capsule. Refuse such a path before anything is sent.
    const pathname = path.split(/[?#]/, 1)[0] ?? "";
    if (pathname.split("/").some((s) => /^(\.|%2e){1,2}$/i.test(s))) {
      throw new CapsulateError(`Refusing ${method} ${path}: an id may not be "." or ".."`, {
        status: 0,
        request: { method, path },
      });
    }
    const url = this.url(path, opts.query);
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...this.authHeader(),
      ...(this.cfg.headers ?? {}),
      ...(opts.headers ?? {}),
    };
    if (this.cfg.userAgent) headers["User-Agent"] = this.cfg.userAgent;

    let bodyInit: BodyInit | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      bodyInit = JSON.stringify(opts.body);
    }

    const controller = new AbortController();
    const waitMs = Math.max(this.cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS, opts.minTimeoutMs ?? 0);
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, waitMs);
    const signal = opts.signal ?? controller.signal;

    let res: Response;
    try {
      res = await this.doFetch(url, { method, headers, body: bodyInit, signal });
    } catch (err: unknown) {
      clearTimeout(timeout);
      if (timedOut && !opts.signal) {
        // "This operation was aborted" read like a dropped connection; say it was this client that stopped waiting.
        throw new CapsulateError(
          `No answer to ${method} ${path} within ${fmtWait(waitMs)}: the client stopped waiting (its timeoutMs). ` +
            `The request may still be running on the server.`,
          { status: 0, request: { method, path } },
        );
      }
      let msg = err instanceof Error ? err.message : String(err);
      // Node's fetch reports "fetch failed" and hides the reason (ENOTFOUND, ECONNREFUSED,
      // a TLS error) on err.cause; surface it so users can see why.
      const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
      const detail = cause?.code || cause?.message;
      if (detail && !msg.includes(detail)) msg += ` (${detail})`;
      throw new CapsulateError(`Network error calling ${method} ${path}: ${msg}`, {
        status: 0,
        request: { method, path },
      });
    }
    clearTimeout(timeout);

    if (opts.raw) {
      if (!res.ok) throw await this.toError(res, method, path);
      return res as unknown as T;
    }

    const text = await res.text();
    let parsed: unknown = undefined;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!res.ok) {
      throw new CapsulateError(this.errMessage(res.status, parsed), {
        status: res.status,
        body: parsed,
        request: { method, path },
        retryAfterSec: retryAfter(res),
      });
    }
    return parsed as T;
  }

  private async toError(res: Response, method: string, path: string): Promise<CapsulateError> {
    let body: unknown;
    try {
      body = await res.text();
    } catch {
      /* ignore */
    }
    return new CapsulateError(this.errMessage(res.status, body), {
      status: res.status,
      body,
      request: { method, path },
      retryAfterSec: retryAfter(res),
    });
  }

  private errMessage(status: number, body: unknown): string {
    if (body && typeof body === "object") {
      const b = body as Record<string, unknown>;
      const code = typeof b.error === "string" ? b.error : "";
      const msg = typeof b.message === "string" ? b.message : "";
      // A machine code with a human message ({"error":"browser_error","message":"no element named ..."}):
      // the message says what happened; the code stays on CapsulateError.body.
      const said = msg && (!code || /^[a-z0-9_]+$/.test(code)) ? msg : code;
      if (said) return withSuggestion(said, b.suggestion);
    }
    if (typeof body === "string" && body.trim()) return body.trim();
    return `Request failed with status ${status}`;
  }

  get<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>("GET", path, opts);
  }
  post<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T> {
    return this.request<T>("POST", path, { ...opts, body });
  }
  patch<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T> {
    return this.request<T>("PATCH", path, { ...opts, body });
  }
  put<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T> {
    return this.request<T>("PUT", path, { ...opts, body });
  }
  delete<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>("DELETE", path, opts);
  }
}

/** A wait in words, in seconds like `--timeout`: "120 s", "630 s" ("250 ms" under a second). */
function fmtWait(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${Math.round(ms / 1000)} s`;
}

// The next step a refusal names ({"error":"...limit reached (1)","suggestion":"Free accounts run one capsule at a
// time. Destroy the one that is running, or buy credits to run more at once."}) goes into the message, so the CLI,
// the MCP server and any agent see it and not only the refusal (BUG-121, second fresh user walk, 2026-12-10).
// It stays on CapsulateError.body.suggestion too.
function withSuggestion(said: string, suggestion: unknown): string {
  const next = typeof suggestion === "string" ? suggestion.trim() : "";
  if (!next || said.includes(next)) return said;
  return `${said.trim().replace(/[.:;,\s]+$/, "")}. ${next}`;
}
