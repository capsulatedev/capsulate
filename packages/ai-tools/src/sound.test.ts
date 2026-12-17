// FEAT-88: capsulate_capture_audio answers the loudness (the WAV only when asked), capsulate_play_to_mic posts the
// file, and a capsule without sound is a result the model reads, not a thrown error. Over a fake fetch: no request
// leaves the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capsulate } from "@capsulate/sdk";
import { capsulateToolSpecs } from "./index.js";

function tools(status: number, body: unknown) {
  const calls: Array<{ path: string; body: unknown }> = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    calls.push({ path: new URL(String(input)).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const cap = new Capsulate({ apiKey: "cap_live_test", baseUrl: "https://api.example.test", fetch: fetchImpl, teamId: "team-1" });
  const specs = capsulateToolSpecs(cap);
  const capture = specs.find((s) => s.name === "capsulate_capture_audio");
  const play = specs.find((s) => s.name === "capsulate_play_to_mic");
  assert.ok(capture && play, "the sound tools exist");
  return { capture, play, calls };
}

const heard = { ok: true, format: "wav", rate: 16000, channels: 1, from: "last", durationMs: 2000, peakDb: -12, rmsDb: -20, silent: false, audio: "UklGRg==" };

test("a capture answers the loudness, and the WAV only when asked", async () => {
  const { capture, calls } = tools(200, heard);
  const out = (await capture.execute({ sessionId: "sess-1", seconds: 2, from: "last" })) as Record<string, unknown>;
  assert.equal(calls[0]?.path, "/api/v1/sessions/sess-1/audio/capture");
  assert.deepEqual(calls[0]?.body, { sessionId: "sess-1", seconds: 2, from: "last" });
  assert.equal(out.silent, false);
  assert.equal(out.peakDb, -12);
  assert.equal("audio" in out || "bytes" in out, false, "no WAV in the model's context unless asked");
  const withAudio = (await capture.execute({ sessionId: "sess-1", seconds: 2, includeAudio: true })) as Record<string, unknown>;
  assert.equal(withAudio.audio, "UklGRg==");
  assert.equal("bytes" in withAudio, false);
});

test("play_to_mic posts the file, and no sound is sound_unavailable", async () => {
  const { play, calls } = tools(200, { ok: true, durationMs: 1500, waited: true });
  assert.deepEqual(await play.execute({ sessionId: "sess-1", audio: "UklGRg==" }), { ok: true, durationMs: 1500, waited: true });
  assert.equal(calls[0]?.path, "/api/v1/sessions/sess-1/audio/play_to_mic");
  assert.deepEqual(calls[0]?.body, { sessionId: "sess-1", audio: "UklGRg==" });
  const off = tools(409, { error: "sound_unavailable", message: "This capsule has no sound: sound is not switched on for this deployment yet." });
  const out = (await off.capture.execute({ sessionId: "sess-1", seconds: 1 })) as { ok: boolean; error?: string; message?: string };
  assert.equal(out.ok, false);
  assert.equal(out.error, "sound_unavailable");
  assert.match(out.message ?? "", /not switched on/);
});
