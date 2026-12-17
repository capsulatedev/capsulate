// cap webhooks: where the team's events go (FEAT-91). Each delivery is signed (Standard Webhooks) and retried for
// about 9 hours; verify one with verifyWebhook from @capsulate/sdk. Owners and admins; an API key needs the admin scope.

import type { Command } from "commander";
import type { WebhookEventType } from "@capsulate/sdk";
import { withClient } from "./_shared.js";
import { result, success, table } from "../output.js";

const EVENTS = ["capsule.handoff", "capsule.handback", "capsule.ask", "capsule.ask.answered"];

export function registerWebhooks(program: Command): void {
  const wh = program.command("webhooks").alias("webhook").description("The team's webhooks: handoffs, hand backs, questions and answers, signed and retried");
  wh.command("list")
    .description("List the team's webhooks")
    .action((_o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.webhooks.list();
        result(list, (rows: any[]) =>
          rows.length === 0
            ? "No webhooks yet. Add one: cap webhooks add https://example.com/hook"
            : table(rows.map((w) => ({ id: w.id, url: w.url, events: (w.events ?? []).length ? w.events.join(",") : "every event", description: w.description ?? "" })), ["id", "url", "events", "description"]),
        );
      }),
    );
  wh.command("add <url>")
    .description("Add a webhook (at most 5); its signing secret is shown once")
    .option("-e, --event <type...>", `Only these events (${EVENTS.join(", ")}); left out, every event`)
    .option("-d, --description <text>", "What it is for")
    .action((url: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const o = command.opts<{ event?: string[]; description?: string }>();
        const w = await client.webhooks.create({ url, events: o.event as WebhookEventType[] | undefined, description: o.description });
        result(
          w,
          (d: any) =>
            `✓ Added webhook ${d.id} for ${(d.events ?? []).length ? d.events.join(", ") : "every event"}\n\n  ${d.secret}\n\n` +
            `  The signing secret: keep it on the receiving server and check each delivery with verifyWebhook. It is not shown again (cap webhooks rotate ${d.id} makes a new one).\n` +
            `  Try it: cap webhooks test ${d.id}`,
        );
      }),
    );
  wh.command("remove <webhookId>")
    .alias("rm")
    .description("Remove a webhook and its delivery log")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        await client.webhooks.delete(id);
        success(`Removed webhook ${id}`);
      }),
    );
  wh.command("rotate <webhookId>")
    .description("A new signing secret; the old one keeps signing for a day")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const w = await client.webhooks.rotateSecret(id);
        result(w, (d: any) => `✓ New signing secret for ${d.id}\n\n  ${d.secret}\n\n  The old one keeps signing beside it until ${d.previousSecretValidUntil}.`);
      }),
    );
  wh.command("test <webhookId>")
    .description("Send a webhook.test event now")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const r = await client.webhooks.test(id);
        result(r, (d: any) =>
          d.ok ? `✓ Delivered (${d.delivery?.lastStatusCode})` : `✗ Not delivered: ${d.delivery?.lastError || `the endpoint answered ${d.delivery?.lastStatusCode}`}`,
        );
        if (!r.ok) process.exitCode = 1;
      }),
    );
  wh.command("deliveries <webhookId>")
    .description("The webhook's latest deliveries, newest first")
    .action((id: string, _o, command: Command) =>
      withClient(command, async (client) => {
        const list = await client.webhooks.deliveries(id);
        result(list, (rows: any[]) =>
          table(
            rows.map((d) => ({ id: d.id, type: d.type, status: d.status, attempts: d.attempts, last: d.lastError || d.lastStatusCode || "", at: d.createdAt })),
            ["id", "type", "status", "attempts", "last", "at"],
          ),
        );
      }),
    );
}
