import type { Http } from "./http.js";

/** Shared context handed to every resource: the transport + a lazy team resolver. */
export interface ClientContext {
  http: Http;
  /** Resolve a team id: the explicit arg, else the configured team, else the user's first team. */
  resolveTeamId(explicit?: string): Promise<string>;
  /**
   * The team for a launch: as resolveTeamId, except that an API key needs no lookup (FEAT-34). A key belongs to one
   * team and the API launches into it when the body names none, so asking GET /teams first only added a round trip.
   * Undefined means "leave it to the API".
   */
  launchTeamId?(explicit?: string): Promise<string | undefined>;
}

/**
 * A snapshot's or template's size as the SDK hands it out (BUG-128). The API names it `bytes`; SDK 0.8.1 and older
 * typed it `sizeBytes`, which the API never sent, so the CLI showed every checkpoint as 0 B. `sizeBytes` stays as a
 * copy of `bytes` for code written against those versions.
 */
export function withSizeBytes<T extends { bytes?: number; sizeBytes?: number }>(x: T): T {
  if (x && typeof x === "object" && typeof x.bytes === "number" && x.sizeBytes === undefined) x.sizeBytes = x.bytes;
  return x;
}

/** Base64-encode a UTF-8 string (binary-safe, works in Node and browsers). */
export function encodeBase64(text: string): string {
  if (typeof Buffer !== "undefined") return Buffer.from(text, "utf-8").toString("base64");
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Base64-encode bytes (works in Node and browsers, in chunks so a large file does not overflow the stack). */
export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Decode base64 to bytes. */
export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** Decode base64 to a UTF-8 string. */
export function decodeBase64(b64: string): string {
  if (typeof Buffer !== "undefined") return Buffer.from(b64, "base64").toString("utf-8");
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
