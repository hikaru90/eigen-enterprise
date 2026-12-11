import { isMessageStatus, MARKETING_SOURCES, type MessageStatus } from '../status'
import { emailEventType } from './events'

/**
 * What a webhook's `data` holds for each event (Owlery's EmailBasePayload, ContactPayload, DomainPayload),
 * built from the rows the outbox points at. Pure: the service loads the rows. Never a message body, never a
 * contact's confirmation token, never a DKIM key.
 */

export type MailKindOfSource = 'transactional' | 'marketing'

export const kindOfSource = (source: string): MailKindOfSource =>
  (MARKETING_SOURCES as readonly string[]).includes(source) ? 'marketing' : 'transactional'

export type MessageForPayload = {
  id: string
  source: string
  status: string
  fromAddress: string
  toAddress: string
  subject: string
  templateId: string | null
  contactId: string | null
  flowId: string | null
  apiKeyName: string | null
  sesMessageId: string | null
}

export type MessageEventForPayload = {
  id: string
  status: string
  detail: Record<string, unknown> | null
  occurredAt: Date
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** The event-specific part, named as Owlery names it (bounce, open, click, failed, suppression …). */
function eventDetail(status: MessageStatus, d: Record<string, unknown>, at: string): Record<string, unknown> {
  switch (status) {
    case 'bounced':
      return { bounce: { type: str(d.bounceType) ?? 'Undetermined', subType: str(d.bounceSubType), message: str(d.diagnostic) } }
    case 'complained':
      return { complaint: { feedbackType: str(d.feedbackType) } }
    case 'opened':
      return { open: { timestamp: at, userAgent: str(d.userAgent) } }
    case 'clicked':
      return { click: { timestamp: at, url: str(d.link) } }
    case 'failed':
      return { failed: { reason: str(d.error) ?? 'unknown', reputationHold: d.reputation === true } }
    case 'suppressed':
      return { suppression: { reason: str(d.reason) } }
    case 'rejected':
      return { reject: { reason: str(d.reason) } }
    case 'rendering_failure':
      return { renderingFailure: { error: str(d.error) } }
    case 'delivery_delayed':
      return { delay: { type: str(d.delayType) } }
    case 'scheduled':
      return { schedule: { at: str(d.at) } }
    default:
      return {}
  }
}

/** One timeline entry of one message as a webhook event; null for a status the catalog does not know. */
export function messageEventPayload(
  message: MessageForPayload,
  event: MessageEventForPayload,
): { type: string; data: Record<string, unknown> } | null {
  if (!isMessageStatus(event.status)) return null
  const occurredAt = event.occurredAt.toISOString()
  return {
    type: emailEventType(event.status),
    data: {
      id: message.id,
      status: event.status,
      currentStatus: message.status,
      from: message.fromAddress,
      to: [message.toAddress],
      subject: message.subject,
      source: message.source,
      kind: kindOfSource(message.source),
      templateId: message.templateId,
      contactId: message.contactId,
      flowId: message.flowId,
      apiKey: message.apiKeyName,
      sesMessageId: message.sesMessageId,
      occurredAt,
      ...eventDetail(event.status, event.detail ?? {}, occurredAt),
    },
  }
}

/** A row of mail_contacts, camelCase (a live row) or snake_case (the trigger's snapshot of a deleted one). */
export function contactPayload(row: Record<string, unknown>, listName: string | null): Record<string, unknown> {
  const pick = (camel: string, snake: string) => (camel in row ? row[camel] : row[snake])
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? new Date(v).toISOString() : null)
  const status = str(pick('status', 'status'))
  return {
    id: pick('id', 'id'),
    email: pick('email', 'email'),
    listId: pick('listId', 'list_id'),
    listName,
    status,
    subscribed: status === 'subscribed',
    firstName: pick('firstName', 'first_name') ?? null,
    lastName: pick('lastName', 'last_name') ?? null,
    properties: pick('properties', 'properties') ?? {},
    unsubscribeReason: pick('unsubscribeReason', 'unsubscribe_reason') ?? null,
    confirmedAt: iso(pick('confirmedAt', 'confirmed_at')),
    createdAt: iso(pick('createdAt', 'created_at')),
    updatedAt: iso(pick('updatedAt', 'updated_at')),
  }
}

/** The contact events one outbox row means: created / updated / deleted, plus a subscribe change. */
export function contactEventTypes(op: 'INSERT' | 'UPDATE' | 'DELETE', status: string | null, oldStatus: string | null): string[] {
  if (op === 'DELETE') return ['contact.deleted']
  const types = [op === 'INSERT' ? 'contact.created' : 'contact.updated']
  const before = op === 'INSERT' ? null : oldStatus
  if (status !== before) {
    if (status === 'subscribed') types.push('contact.subscribed')
    if (status === 'unsubscribed') types.push('contact.unsubscribed')
  }
  return types
}

/** A row of mail_domains, camelCase or the trigger's snake_case snapshot. */
export function domainPayload(row: Record<string, unknown>): Record<string, unknown> {
  const pick = (camel: string, snake: string) => (camel in row ? row[camel] : row[snake])
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? new Date(v).toISOString() : null)
  return {
    id: pick('id', 'id'),
    name: pick('name', 'name'),
    status: pick('status', 'status'),
    region: pick('region', 'region'),
    dkimStatus: pick('dkimStatus', 'dkim_status'),
    mailFromStatus: pick('mailFromStatus', 'mail_from_status'),
    dmarcAdded: pick('dmarcAdded', 'dmarc_added'),
    tracking: pick('tracking', 'tracking'),
    receiving: pick('receiving', 'receiving'),
    createdAt: iso(pick('createdAt', 'created_at')),
    updatedAt: iso(pick('updatedAt', 'updated_at')),
  }
}

/** The domain events one outbox row means; `verified` when Amazon's status turned SUCCESS. */
export function domainEventTypes(op: 'INSERT' | 'UPDATE' | 'DELETE', status: string | null, oldStatus: string | null): string[] {
  if (op === 'DELETE') return ['domain.deleted']
  if (op === 'INSERT') return status === 'SUCCESS' ? ['domain.created', 'domain.verified'] : ['domain.created']
  return status === 'SUCCESS' && oldStatus !== 'SUCCESS' ? ['domain.updated', 'domain.verified'] : ['domain.updated']
}
