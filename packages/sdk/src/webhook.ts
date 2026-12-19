// verifyWebhook: check that a delivery came from Capsulate (FEAT-91). Standard Webhooks signatures: "v1," +
// base64(HMAC-SHA256(secret, id + "." + timestamp + "." + body)); several signatures can come at once during a
// secret rotation. Web Crypto only, so it runs in Node 18+, Deno, Bun, browsers and edge runtimes.

import type { WebhookEvent } from "./types.js";

/** Headers as a Fetch `Headers`, or a plain object (Node's `req.headers`). */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>;

export interface VerifyWebhookOptions {
  /** Refuse a delivery stamped further than this from now (default 300 seconds), so a captured one cannot be replayed. */
  toleranceSec?: number;
  /** The clock (tests). */
  now?: Date;
}

/** Thrown when a delivery does not verify. */
export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
  }
}

function header(h: WebhookHeaders, name: string): string {
  if (typeof (h as Headers).get === "function") return (h as Headers).get(name) ?? "";
  const rec = h as Record<string, string | string[] | undefined>;
  const key = Object.keys(rec).find((k) => k.toLowerCase() === name);
  const v = key === undefined ? undefined : rec[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

async function subtle(): Promise<SubtleCrypto> {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.subtle) return c.subtle;
  // Node 18 keeps Web Crypto under node:crypto.
  const nodeCrypto = (await import("node:crypto")) as unknown as { webcrypto: Crypto };
  return nodeCrypto.webcrypto.subtle;
}

function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Verify a webhook delivery with the webhook's secret (`whsec_...`) and return its event. Pass the raw body exactly
 * as received: a body parsed and serialized again will not verify. Throws `WebhookVerificationError` otherwise.
 */
export async function verifyWebhook<T = Record<string, unknown>>(
  secret: string,
  headers: WebhookHeaders,
  body: string | Uint8Array,
  opts: VerifyWebhookOptions = {},
): Promise<WebhookEvent<T>> {
  const id = header(headers, "webhook-id");
  const ts = header(headers, "webhook-timestamp");
  const sigs = header(headers, "webhook-signature");
  if (!id || !ts || !sigs) throw new WebhookVerificationError("missing webhook-id, webhook-timestamp or webhook-signature");
  const t = Number(ts);
  if (!Number.isInteger(t)) throw new WebhookVerificationError("webhook-timestamp is not a number");
  const now = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  if (Math.abs(now - t) > (opts.toleranceSec ?? 300)) {
    throw new WebhookVerificationError("webhook-timestamp is outside the tolerance (a replay, or a wrong clock)");
  }
  if (typeof secret !== "string") throw new WebhookVerificationError("no webhook secret: pass the whsec_... secret of the webhook");
  let key: Uint8Array;
  try {
    key = fromBase64(secret.replace(/^whsec_/, ""));
  } catch {
    throw new WebhookVerificationError("the secret is not a webhook secret (whsec_...)");
  }
  // An empty key is one anyone can sign with: an unset secret must refuse every delivery.
  if (key.length === 0) throw new WebhookVerificationError("no webhook secret: pass the whsec_... secret of the webhook");
  const raw = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const prefix = new TextEncoder().encode(`${id}.${ts}.`);
  const msg = new Uint8Array(prefix.length + raw.length);
  msg.set(prefix, 0);
  msg.set(raw, prefix.length);
  const s = await subtle();
  const k = await s.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = "v1," + toBase64(new Uint8Array(await s.sign("HMAC", k, msg as BufferSource)));
  if (!sigs.split(" ").some((sig) => equal(sig, want))) throw new WebhookVerificationError("no signature matches");
  try {
    return JSON.parse(new TextDecoder().decode(raw)) as WebhookEvent<T>;
  } catch {
    throw new WebhookVerificationError("the body is not JSON");
  }
}
