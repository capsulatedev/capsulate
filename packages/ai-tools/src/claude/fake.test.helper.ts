// A capsule behind a fake fetch, for the adapter's tests: the real SDK client builds every request, and this answers
// the routes a desktop capsule has. Screenshots are sized the way the node agent sizes them (crop, then round(w * s)).
// No request leaves the process, and nothing here drives a browser.

import { Capsulate, type Capsule } from "@capsulate/sdk";

export type Call = { method: string; path: string; body: any };

export interface FakeDesktop {
  width: number;
  height: number;
  cursor: { x: number; y: number };
  /** The capsule's template id (default ubuntu-22.04-desktop). */
  template?: string;
  /** Answer a route yourself (return undefined to fall through to the desktop). */
  override?: (path: string, body: any) => { status: number; body: unknown } | undefined;
}

export async function fakeCapsule(desk: FakeDesktop): Promise<{ capsule: Capsule; calls: Call[]; desk: FakeDesktop }> {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const path = u.pathname.replace(/^\/api\/v1/, "");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path !== "/sessions/c1") calls.push({ method: init?.method || "GET", path, body });
    const a = desk.override?.(path, body) ?? answer(desk, path, body);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const capsule = await cap.capsules.get("c1");
  return { capsule, calls, desk };
}

function answer(desk: FakeDesktop, path: string, body: any): { status: number; body: unknown } {
  if (path === "/sessions/c1") {
    return { status: 200, body: { sessionId: "c1", status: "active", templateId: desk.template ?? "ubuntu-22.04-desktop" } };
  }
  if (path === "/sessions/c1/screen") {
    return { status: 200, body: { width: desk.width, height: desk.height, cursor: desk.cursor } };
  }
  if (path === "/sessions/c1/screenshot") {
    const area = body?.w > 0 ? { x: body.x ?? 0, y: body.y ?? 0, w: body.w, h: body.h } : { x: 0, y: 0, w: desk.width, h: desk.height };
    const s = body?.scale > 0 && body.scale < 1 ? body.scale : 1;
    const out: Record<string, unknown> = {
      imageB64: "SU1BR0U=",
      width: Math.max(1, Math.round(area.w * s)),
      height: Math.max(1, Math.round(area.h * s)),
      format: body?.format === "jpeg" ? "jpeg" : "png",
    };
    if (s !== 1) out.scale = s;
    if (body?.w > 0) out.region = area;
    return { status: 200, body: out };
  }
  return { status: 200, body: { ok: true } };
}

export const humanInControl = { status: 409, body: { error: "human_in_control", message: "a person holds the screen" } };
