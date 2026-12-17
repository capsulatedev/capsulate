// Webhooks (FEAT-91): where the team's events go. Each delivery is signed with Standard Webhooks signatures
// (headers webhook-id, webhook-timestamp, webhook-signature) and retried for about 9 hours; check one with
// `verifyWebhook`. Owners and admins manage them; an API key needs the admin scope.

import type { ClientContext } from "../internal.js";
import type { Webhook, WebhookDelivery, WebhookEventType, WebhookTestResult } from "../types.js";

const enc = encodeURIComponent;

export interface CreateWebhookOptions {
  /** An https URL on a public host. */
  url: string;
  /** The event types to send; left out, every event, new types included. */
  events?: WebhookEventType[];
  description?: string;
  teamId?: string;
}

export class Webhooks {
  constructor(private readonly ctx: ClientContext) {}

  private async base(teamId?: string): Promise<string> {
    return `/teams/${enc(await this.ctx.resolveTeamId(teamId))}/webhooks`;
  }

  /** The team's webhooks (never their secrets). */
  async list(teamId?: string): Promise<Webhook[]> {
    const r = await this.ctx.http.get<{ webhooks?: Webhook[] }>(await this.base(teamId));
    return r?.webhooks ?? [];
  }

  /** Add a webhook (at most 5 for a team). The answer carries its signing `secret`, shown only here and on a rotation. */
  async create(opts: CreateWebhookOptions): Promise<Webhook> {
    const { teamId, ...body } = opts;
    return this.ctx.http.post<Webhook>(await this.base(teamId), body);
  }

  /** Remove a webhook and its delivery log. */
  async delete(webhookId: string, teamId?: string): Promise<void> {
    await this.ctx.http.delete<void>(`${await this.base(teamId)}/${enc(webhookId)}`);
  }

  /** A new signing secret. The old one keeps signing beside it for a day, so a receiver can switch without a gap. */
  async rotateSecret(webhookId: string, teamId?: string): Promise<Webhook> {
    return this.ctx.http.post<Webhook>(`${await this.base(teamId)}/${enc(webhookId)}/rotate`, {});
  }

  /** Send a `webhook.test` event now and say how it went. */
  async test(webhookId: string, teamId?: string): Promise<WebhookTestResult> {
    return this.ctx.http.post<WebhookTestResult>(`${await this.base(teamId)}/${enc(webhookId)}/test`, {});
  }

  /** The webhook's latest deliveries (up to 50, kept 7 days), newest first. */
  async deliveries(webhookId: string, teamId?: string): Promise<WebhookDelivery[]> {
    const r = await this.ctx.http.get<{ deliveries?: WebhookDelivery[] }>(`${await this.base(teamId)}/${enc(webhookId)}/deliveries`);
    return r?.deliveries ?? [];
  }
}
