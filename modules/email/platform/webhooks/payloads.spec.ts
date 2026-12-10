import { describe, expect, it } from 'vitest'
import { CAMPAIGN_EVENT_TYPES } from '../campaigns/events'
import { endpointWants, isWebhookEventType, kernelWebhookEvents, SUBSCRIBABLE_WEBHOOK_EVENTS, WEBHOOK_EVENT_TYPES } from './events'
import { contactEventTypes, contactPayload, domainEventTypes, kindOfSource, messageEventPayload } from './payloads'

const message = {
  id: 'm1',
  source: 'api',
  status: 'opened',
  fromAddress: 'hello@kindred.com',
  toAddress: 'ada@example.com',
  subject: 'Your receipt',
  templateId: null,
  contactId: null,
  flowId: null,
  apiKeyName: 'shop',
  sesMessageId: 'ses-1',
}

describe('the webhook event catalog (Owlery webhook-events)', () => {
  it('has one email.<status> per sent-mail status, contact, domain and the test event', () => {
    for (const t of ['email.queued', 'email.sent', 'email.delivered', 'email.bounced', 'email.complained', 'email.opened', 'email.clicked', 'email.rejected', 'email.failed', 'email.suppressed', 'email.cancelled', 'email.scheduled', 'email.delivery_delayed', 'email.rendering_failure']) {
      expect(isWebhookEventType(t), t).toBe(true)
    }
    for (const t of ['contact.created', 'contact.updated', 'contact.deleted', 'contact.subscribed', 'contact.unsubscribed', 'domain.created', 'domain.verified', 'domain.updated', 'domain.deleted', 'webhook.test']) {
      expect(WEBHOOK_EVENT_TYPES).toContain(t)
    }
    expect(SUBSCRIBABLE_WEBHOOK_EVENTS.map((e) => e.type)).not.toContain('webhook.test')
    expect(isWebhookEventType('email.nope')).toBe(false)
  })

  it('an endpoint with no events chosen gets everything; the test event goes to everyone', () => {
    expect(endpointWants([], 'email.sent')).toBe(true)
    expect(endpointWants(['email.sent'], 'email.bounced')).toBe(false)
    expect(endpointWants(['email.sent'], 'webhook.test')).toBe(true)
  })

  it('a kernel-bus mirror is one catalog line', () => {
    expect(kernelWebhookEvents([{ type: 'campaign.sent', group: 'campaign', kernel: 'email.campaign_sent' }])).toEqual(new Map([['email.campaign_sent', 'campaign.sent']]))
  })

  it('every campaign bus event can be subscribed to as campaign.<what>', () => {
    const mirrored = kernelWebhookEvents()
    for (const type of CAMPAIGN_EVENT_TYPES) expect(mirrored.get(type)).toBe(type.replace('email.campaign_', 'campaign.'))
  })
})

describe('payloads (Owlery EmailBasePayload & co.)', () => {
  it('a message event names the mail, never its body, with the event detail Owlery names', () => {
    const at = new Date('2026-12-10T09:00:00Z')
    const opened = messageEventPayload(message, { id: 'e1', status: 'opened', detail: { userAgent: 'Mail' }, occurredAt: at })
    expect(opened).toEqual({
      type: 'email.opened',
      data: expect.objectContaining({ id: 'm1', status: 'opened', from: 'hello@kindred.com', to: ['ada@example.com'], kind: 'transactional', apiKey: 'shop', open: { timestamp: at.toISOString(), userAgent: 'Mail' } }),
    })
    const clicked = messageEventPayload(message, { id: 'e2', status: 'clicked', detail: { link: 'https://x.co' }, occurredAt: at })
    expect(clicked!.data).toMatchObject({ click: { url: 'https://x.co' } })
    const failed = messageEventPayload(message, { id: 'e3', status: 'failed', detail: { error: 'held', reputation: true }, occurredAt: at })
    expect(failed!.data).toMatchObject({ failed: { reason: 'held', reputationHold: true } })
    expect(messageEventPayload(message, { id: 'e4', status: 'weird', detail: null, occurredAt: at })).toBeNull()
  })

  it('flow mail is marketing, everything else transactional', () => {
    expect(kindOfSource('flow')).toBe('marketing')
    expect(kindOfSource('api')).toBe('transactional')
  })

  it('contacts: created / updated / deleted plus the subscribe change', () => {
    expect(contactEventTypes('INSERT', 'pending', null)).toEqual(['contact.created'])
    expect(contactEventTypes('INSERT', 'subscribed', null)).toEqual(['contact.created', 'contact.subscribed'])
    expect(contactEventTypes('UPDATE', 'subscribed', 'pending')).toEqual(['contact.updated', 'contact.subscribed'])
    expect(contactEventTypes('UPDATE', 'unsubscribed', 'subscribed')).toEqual(['contact.updated', 'contact.unsubscribed'])
    expect(contactEventTypes('UPDATE', 'subscribed', 'subscribed')).toEqual(['contact.updated'])
    expect(contactEventTypes('DELETE', 'subscribed', 'subscribed')).toEqual(['contact.deleted'])
  })

  it('a contact snapshot (snake_case, from the trigger) reads like a live row', () => {
    const p = contactPayload({ id: 'c1', list_id: 'l1', email: 'a@b.co', status: 'subscribed', first_name: 'Ada', created_at: '2026-12-01T00:00:00Z' }, 'News')
    expect(p).toMatchObject({ id: 'c1', listId: 'l1', listName: 'News', subscribed: true, firstName: 'Ada', createdAt: '2026-12-01T00:00:00.000Z' })
  })

  it('domains: verified on the move to SUCCESS', () => {
    expect(domainEventTypes('INSERT', 'PENDING', null)).toEqual(['domain.created'])
    expect(domainEventTypes('INSERT', 'SUCCESS', null)).toEqual(['domain.created', 'domain.verified'])
    expect(domainEventTypes('UPDATE', 'SUCCESS', 'PENDING')).toEqual(['domain.updated', 'domain.verified'])
    expect(domainEventTypes('UPDATE', 'SUCCESS', 'SUCCESS')).toEqual(['domain.updated'])
    expect(domainEventTypes('DELETE', 'SUCCESS', 'SUCCESS')).toEqual(['domain.deleted'])
  })
})
