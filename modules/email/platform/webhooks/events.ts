import { MESSAGE_STATUSES, type MessageStatus } from '../status'

/**
 * The events an outbound webhook can subscribe to (ported from Owlery's src/lib/server/webhook-events.ts).
 * Shared by the server and the Email pages (no server imports here).
 *
 * Where each comes from:
 * - `email.*`: one per status of the sent-mail log (status.ts) — every entry on a message's timeline, written
 *   by the send path and by SES delivery events alike, reaches the outbox through a database trigger
 *   (migration 0271), so no code path can forget to emit.
 * - `contact.*`: people on the company's lists (mail_contacts), by trigger as well.
 * - `domain.*`: sender domains (mail_domains), by trigger as well.
 * - `kernel`: an event another module emits on the kernel event bus (src/lib/kernel/event-catalog.ts), read
 *   in order by the email tick (webhooks/service.ts drainBus). Adding one is ONE line below:
 *   `{ type: 'campaign.sent', group: 'campaign', kernel: 'email.campaign_sent' }` — the kernel event's payload
 *   becomes the webhook's `data` as is.
 * - `webhook.test`: the "Send test" button.
 */

export const WEBHOOK_EVENT_VERSION = '2026-12-10'

export type WebhookEventGroup = 'email' | 'contact' | 'domain' | 'campaign' | 'webhook'

export type WebhookEventDef = {
  type: string
  group: WebhookEventGroup
  /** A kernel event bus type this webhook event mirrors (CORE_EVENTS key). */
  kernel?: string
}

/** One email.<status> event per status of the sent-mail log. */
export const emailEventType = (status: MessageStatus): `email.${MessageStatus}` => `email.${status}`

export const WEBHOOK_EVENT_CATALOG: readonly WebhookEventDef[] = [
  ...MESSAGE_STATUSES.map((s) => ({ type: emailEventType(s), group: 'email' as const })),
  { type: 'contact.created', group: 'contact' },
  { type: 'contact.updated', group: 'contact' },
  { type: 'contact.subscribed', group: 'contact' },
  { type: 'contact.unsubscribed', group: 'contact' },
  { type: 'contact.deleted', group: 'contact' },
  { type: 'domain.created', group: 'domain' },
  { type: 'domain.verified', group: 'domain' },
  { type: 'domain.updated', group: 'domain' },
  { type: 'domain.deleted', group: 'domain' },
  // Kernel-bus events (campaigns and other modules): one line each, see above.
  // Campaigns (campaigns/events.ts CAMPAIGN_EVENT_TYPES; Owlery's campaign webhooks): the bus payload is the data.
  { type: 'campaign.created', group: 'campaign', kernel: 'email.campaign_created' },
  { type: 'campaign.updated', group: 'campaign', kernel: 'email.campaign_updated' },
  { type: 'campaign.deleted', group: 'campaign', kernel: 'email.campaign_deleted' },
  { type: 'campaign.scheduled', group: 'campaign', kernel: 'email.campaign_scheduled' },
  { type: 'campaign.started', group: 'campaign', kernel: 'email.campaign_started' },
  { type: 'campaign.paused', group: 'campaign', kernel: 'email.campaign_paused' },
  { type: 'campaign.resumed', group: 'campaign', kernel: 'email.campaign_resumed' },
  { type: 'campaign.sent', group: 'campaign', kernel: 'email.campaign_sent' },
  { type: 'campaign.mail_sent', group: 'campaign', kernel: 'email.campaign_mail_sent' },
  { type: 'campaign.mail_suppressed', group: 'campaign', kernel: 'email.campaign_mail_suppressed' },
  { type: 'campaign.mail_failed', group: 'campaign', kernel: 'email.campaign_mail_failed' },
  { type: 'campaign.mail_delivered', group: 'campaign', kernel: 'email.campaign_mail_delivered' },
  { type: 'campaign.mail_opened', group: 'campaign', kernel: 'email.campaign_mail_opened' },
  { type: 'campaign.mail_clicked', group: 'campaign', kernel: 'email.campaign_mail_clicked' },
  { type: 'campaign.mail_bounced', group: 'campaign', kernel: 'email.campaign_mail_bounced' },
  { type: 'campaign.mail_complained', group: 'campaign', kernel: 'email.campaign_mail_complained' },
  { type: 'campaign.mail_unsubscribed', group: 'campaign', kernel: 'email.campaign_mail_unsubscribed' },
  { type: 'webhook.test', group: 'webhook' },
]

export const WEBHOOK_EVENT_TYPES: readonly string[] = WEBHOOK_EVENT_CATALOG.map((e) => e.type)

/** The events an endpoint can choose (the test event goes to every endpoint, chosen or not). */
export const SUBSCRIBABLE_WEBHOOK_EVENTS: readonly WebhookEventDef[] = WEBHOOK_EVENT_CATALOG.filter((e) => e.group !== 'webhook')

export function isWebhookEventType(value: string): boolean {
  return WEBHOOK_EVENT_TYPES.includes(value)
}

/** kernel event type → webhook event type, for the bus bridge. */
export function kernelWebhookEvents(catalog: readonly WebhookEventDef[] = WEBHOOK_EVENT_CATALOG): Map<string, string> {
  return new Map(catalog.filter((e) => e.kernel).map((e) => [e.kernel!, e.type]))
}

/** Does an endpoint subscribed to `eventTypes` (empty = all) get `type`? The test event goes to everyone. */
export function endpointWants(eventTypes: readonly string[], type: string): boolean {
  return type === 'webhook.test' || eventTypes.length === 0 || eventTypes.includes(type)
}

/** Does an endpoint limited to `domains` (empty = all) get an event from `domain` (null = not about one domain)? */
export function endpointCoversDomain(domains: readonly string[], domain: string | null): boolean {
  return domain === null || domains.length === 0 || domains.includes(domain.toLowerCase())
}
