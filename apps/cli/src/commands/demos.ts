import type { Command } from "commander";
import { withClient } from "./_shared.js";
import { info, result, success, table } from "../output.js";
import { demoFromRepo } from "../demoRepo.js";

export function registerDemos(program: Command): void {
  const demo = program.command("demo").description("Public demo links: anyone with the link gets their own short-lived capsule");

  demo
    .command("create <name>")
    .description("Create a public demo link from a template or one of your saved templates")
    .option("-t, --template <id>", "Template id (a desktop template is recommended)")
    .option("--snapshot <id>", "A saved template to restore for each visitor, your app installed (cap templates lists them)")
    .option("--start-url <url>", "Desktops: the page the visitor's browser opens full screen, e.g. http://localhost:8080")
    .option("-s, --size <size>", "Resource size", "1c2g")
    .option("-p, --permission <perm>", "interactive | read-only", "interactive")
    .option("--ttl <minutes>", "Per-session TTL in minutes", (v) => parseInt(v, 10), 30)
    .option("--max <n>", "Max concurrent live sessions (0 = unlimited)", (v) => parseInt(v, 10), 0)
    .option("--require-email", "Collect visitor email before launch")
    .option("--record", "Record each demo session for replay")
    .action((name: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const o = command.opts<{ template?: string; snapshot?: string; startUrl?: string; size?: string; permission?: any; ttl?: number; max?: number; requireEmail?: boolean; record?: boolean }>();
        if (!o.template && !o.snapshot) throw new Error("Give --template <id> or --snapshot <id> (cap templates lists your saved templates)");
        const d = await client.demos.create({
          name,
          templateId: o.template,
          snapshotId: o.snapshot,
          startUrl: o.startUrl,
          size: o.size,
          permission: o.permission,
          ttlMinutes: o.ttl,
          maxConcurrent: o.max,
          requireEmail: o.requireEmail,
          record: o.record,
        });
        result(d, (x: any) => `✓ Demo link created: ${x.id}\n  Share: ${client.demos.url(x.id)}`);
      }),
    );

  demo
    .command("repo <git-url>")
    .description(
      "Demo a public repository in one command: install it on a desktop capsule, start it on boot, save it as a template and make the demo link",
    )
    .option("--name <name>", "Demo link name (default: the repository's name)")
    .option("--ref <branch>", "Branch or tag to clone (default: the repository's default branch)")
    .option("--setup <cmd>", "Install once, as root in the repository folder (default with a compose file: docker compose up -d --build)")
    .option("--run <cmd>", "The app's command, kept running from boot by a service (not needed with a compose file)")
    .option("--start-url <url>", "The page the visitor's browser opens full screen, e.g. http://localhost:8080")
    .option("-t, --template <id>", "Template to install on", "ubuntu-22.04-desktop")
    .option("-s, --size <size>", "Size of the build capsule and of each visitor capsule", "1c2g")
    .option("--ttl <minutes>", "Minutes each visitor capsule lives", (v) => parseInt(v, 10), 30)
    .option("--max <n>", "Max visitors at once", (v) => parseInt(v, 10), 1)
    .option("-p, --permission <perm>", "interactive | read-only", "interactive")
    .option("--require-email", "Collect visitor email before launch")
    .option("--record", "Record each demo session for replay")
    .option("--ready-timeout <seconds>", "How long --start-url may take to answer before saving (10 to 480)", (v) => parseInt(v, 10), 180)
    .option("--keep", "Keep the build capsule after saving (to look at it); it is destroyed by default")
    .action((repo: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const o = command.opts<{
          name?: string; ref?: string; setup?: string; run?: string; startUrl?: string; template?: string; size?: string;
          ttl?: number; max?: number; permission?: any; requireEmail?: boolean; record?: boolean; readyTimeout?: number; keep?: boolean;
        }>();
        const r = await demoFromRepo(
          client,
          {
            repo, ref: o.ref, name: o.name, setup: o.setup, run: o.run, startUrl: o.startUrl, template: o.template,
            size: o.size, ttlMinutes: o.ttl, maxConcurrent: o.max, permission: o.permission, requireEmail: o.requireEmail,
            record: o.record, waitSec: o.readyTimeout, keep: o.keep,
          },
          info,
        );
        result(r, (x: any) => `✓ Demo link created: ${x.demoId}\n  Share: ${x.url}\n  Saved template: ${x.snapshotId}`);
      }),
    );

  demo
    .command("list")
    .description("List your team's demo links")
    .action((_o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.demos.list();
        result(list, (rows: any[]) =>
          table(
            rows.map((d) => ({ id: d.id, name: d.name, template: d.templateId, snapshot: d.snapshotId || "", active: d.active ? "yes" : "no", launches: d.launchCount })),
            ["id", "name", "template", "snapshot", "active", "launches"],
          ),
        );
      }),
    );

  demo
    .command("get <id>")
    .description("Show a demo link (incl. its public URL)")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const d = await client.demos.get(id);
        result({ ...d, url: client.demos.url(d.id) });
      }),
    );

  demo
    .command("sessions <id>")
    .description("Show a demo link's visit analytics")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.demos.sessions(id);
        result(list, (rows: any[]) =>
          table(
            rows.map((s) => ({ visitor: s.visitorEmail || "anonymous", status: s.status, seconds: s.durationSeconds, started: (s.startedAt || "").slice(0, 19) })),
            ["visitor", "status", "seconds", "started"],
          ),
        );
      }),
    );

  demo
    .command("disable <id>")
    .description("Disable a demo link (its URL stops working)")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.demos.update(id, { active: false });
        success(`Disabled demo ${id}`);
      }),
    );

  demo
    .command("enable <id>")
    .description("Re-enable a disabled demo link")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.demos.update(id, { active: true });
        success(`Enabled demo ${id}`);
      }),
    );

  demo
    .command("delete <id>")
    .description("Delete a demo link")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.demos.delete(id);
        success(`Deleted demo ${id}`);
      }),
    );
}
