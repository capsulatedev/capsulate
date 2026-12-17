import type { Command } from "commander";
import { writeFileSync } from "node:fs";
import { withClient } from "./_shared.js";
import { result, success, table, fmtBytes } from "../output.js";

export function registerExtras(program: Command): void {
  // --- snapshots ---
  const snap = program.command("snapshot").description("Capture & restore capsule snapshots");
  snap
    .command("create <id>")
    .description("Capture a snapshot of a capsule (billed by stored delta)")
    .option("-n, --name <name>", "Snapshot name")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ name?: string }>();
        const s = await client.capsules.snapshots.create(id, local.name);
        result(s, (d: any) => `✓ Snapshot ${d.id} (${fmtBytes(d.bytes)})`);
      }),
    );
  snap
    .command("list <id>")
    .description("List a capsule's snapshots")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.capsules.snapshots.list(id);
        result(list, (rows: any[]) =>
          table(
            rows.map((s) => ({ id: s.id, name: s.name ?? "", size: fmtBytes(s.bytes), created: (s.createdAt ?? "").slice(0, 19) })),
            ["id", "name", "size", "created"],
          ),
        );
      }),
    );
  snap
    .command("delete <id> <snapshotId>")
    .description("Delete a snapshot")
    .action((id: string, snapshotId: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.capsules.snapshots.delete(id, snapshotId);
        success(`Deleted snapshot ${snapshotId}`);
      }),
    );
  snap
    .command("restore <snapshotId>")
    .description("Launch a new capsule from a snapshot")
    .requiredOption("-t, --template <id>", "Base template id of the snapshot")
    .option("-s, --size <size>", "Resource size", "1c2g")
    .option("-w, --wait", "Wait until ACTIVE")
    .action((snapshotId: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ template: string; size?: string; wait?: boolean }>();
        const opts = { template: local.template, size: local.size ?? "1c2g", snapshot: snapshotId };
        const c = local.wait ? await client.capsules.launch(opts) : await client.capsules.create(opts);
        result(c.data, (d: any) => `✓ Restored into ${d.sessionId} (${d.status})`);
      }),
    );

  // --- recordings ---
  const rec = program.command("record").description("Record & replay a desktop capsule");
  rec
    .command("start <id>")
    .description("Start an on-demand recording")
    .option("--fps <n>", "Frame rate, 1 to 30 (default: the launch's --record-fps, else 8); 30 for smooth motion")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ fps?: string }>();
        const r = await client.capsules.recordings.start(id, local.fps ? { fps: parseInt(local.fps, 10) } : {});
        result(r, (d: any) => `✓ recording started${d?.fps ? ` at ${d.fps} fps` : ""}`);
      }),
    );
  rec
    .command("stop <id>")
    .description("Stop the active recording")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.recordings.stop(id);
        result(r, (d: any) => (d?.id ? `✓ saved recording ${d.id} (${fmtBytes(d.bytes)})` : `✓ stopped (nothing captured)`));
      }),
    );
  rec
    .command("status <id>")
    .description("Show recording status")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.capsules.recordings.status(id);
        result(r, (d: any) => `recording: ${d.recording}${d.startedAt ? ` since ${d.startedAt}` : ""}`);
      }),
    );
  rec
    .command("list <id>")
    .description("List a capsule's recordings")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.capsules.recordings.list(id);
        result(list, (rows: any[]) =>
          table(
            rows.map((r) => ({
              id: r.id,
              kind: r.kind ?? "",
              size: fmtBytes(r.bytes),
              created: (r.startedAt ?? r.createdAt ?? "").slice(0, 19),
              deleted: (r.expiresAt ?? "").slice(0, 10),
            })),
            ["id", "kind", "size", "created", "deleted"],
          ),
        );
      }),
    );
  rec
    .command("download <id> <recordingId> <file>")
    .description("Download a recording to a file (mp4)")
    .action((id: string, recordingId: string, file: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const buf = await client.capsules.recordings.downloadBytes(id, recordingId);
        writeFileSync(file, Buffer.from(buf));
        success(`Downloaded ${recordingId} → ${file} (${fmtBytes(buf.byteLength)})`);
      }),
    );
  rec
    .command("all")
    .description("List ALL the team's recordings (capsule + demo replays)")
    .action((_o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.recordings.list();
        result(list, (rows: any[]) =>
          table(
            rows.map((r) => ({ id: r.id, kind: r.kind, source: r.source === "demo" ? `demo:${r.demoName}` : r.sessionId.slice(0, 24), size: fmtBytes(r.bytes), created: (r.startedAt || "").slice(0, 19) })),
            ["id", "kind", "source", "size", "created"],
          ),
        );
      }),
    );
  rec
    .command("policy")
    .description("Whether desktop runs record by default, and how long a run's recordings are kept")
    .action((_o, command: Command) =>
      withClient(command, async (client) => {
        const p = await client.recordings.policy();
        result(p, (d: any) =>
          `desktop runs record by default: ${d.desktopDefault ? "yes (launch with --no-record to skip)" : "no (launch with --record)"}\n` +
          `a run's recordings are kept: ${d.retentionDays > 0 ? `${d.retentionDays} days` : "until deleted"}` +
          (d.receipts ? `\ndesktop runs take a receipt of what they change (launch with --no-receipt to skip)` : ""),
        );
      }),
    );
  rec
    .command("team [mode]")
    .description("Show or set whether your team's desktop runs record by default: on, off, or default (follow Capsulate)")
    .action((mode: string | undefined, _o, command: Command) =>
      withClient(command, async (client) => {
        let v: boolean | null;
        if (mode === undefined) {
          v = await client.recordings.teamSwitch();
        } else {
          const want = { on: true, off: false, default: null }[mode.toLowerCase() as "on" | "off" | "default"];
          if (want === undefined) throw new Error("Give on, off or default.");
          v = await client.recordings.setTeamSwitch(want);
        }
        result({ recordRuns: v }, () =>
          v === null
            ? "your team follows Capsulate's default for recording desktop runs"
            : `your team ${v ? "records" : "does not record"} its desktop runs unless the launch says otherwise`,
        );
      }),
    );
  rec
    .command("rm <recordingId>")
    .description("Delete a recording (frees its stored GB)")
    .action((recordingId: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.recordings.delete(recordingId);
        success(`Deleted recording ${recordingId}`);
      }),
    );

  // --- sharing ---
  const share = program.command("share").description("Share a capsule with guests");
  share
    .command("create <id> <email>")
    .description("Create a share link for a guest")
    .option("-p, --permission <perm>", "read-only | interactive", "read-only")
    .action((id: string, email: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ permission?: any }>();
        const r = await client.sharing.share(id, [{ email, permission: local.permission ?? "read-only" }]);
        result(r, (rows: any[]) => rows.map((g) => `✓ ${g.email}: share ${g.shareId} (passkey ${g.passkey})`).join("\n"));
      }),
    );
  share
    .command("list <id>")
    .description("List a capsule's guests")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.sharing.guests(id);
        result(list, (rows: any[]) =>
          table(rows.map((g) => ({ id: g.id, email: g.guestEmail, permission: g.permission, status: g.status })), ["id", "email", "permission", "status"]),
        );
      }),
    );
  share
    .command("revoke <guestId>")
    .description("Revoke a guest's access")
    .action((guestId: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.sharing.removeGuest(guestId);
        success(`Revoked guest ${guestId}`);
      }),
    );

  // --- ports ---
  const port = program.command("port").description("Forward capsule ports");
  port
    .command("forward <id> <localPort>")
    .description("Forward a port to a public endpoint")
    .option("-n, --name <name>", "Port name")
    .action((id: string, localPort: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const local = command.opts<{ name?: string }>();
        const r = await client.ports.forward(id, parseInt(localPort, 10), local.name);
        result(r, (d: any) => `✓ ${d.privatePort} → public ${d.publicPort}`);
      }),
    );
  port
    .command("rm <id> <publicPort>")
    .description("Remove a port forward")
    .action((id: string, publicPort: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.ports.remove(id, parseInt(publicPort, 10));
        success(`Removed public port ${publicPort}`);
      }),
    );
}
