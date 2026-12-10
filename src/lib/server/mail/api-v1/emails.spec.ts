import { describe, expect, it } from 'vitest'
import type { SendMailInput, SendMailResult } from '../company-mail'
import { createMemoryRateLimiter } from '../api-send'
import { TemplateRenderError } from '../../../../../modules/email/platform/templates/service'
import { serializeEmail, v1BatchSchema, v1SendOne, v1SendSchema, type V1SendDeps } from './emails'
import type { MessageRow } from '../../../../../modules/email/platform/store'

const key = { id: 'k1', name: 'shop', userId: 'u1', isAdmin: false }
const TPL = '00000000-0000-4000-8000-000000000001'

function deps(over: Partial<V1SendDeps> = {}) {
  const sent: SendMailInput[] = []
  const d: V1SendDeps = {
    mail: {
      isConfigured: async () => true,
      send: async (input): Promise<SendMailResult> => {
        sent.push(input)
        return { id: `m${sent.length}`, status: input.scheduledAt ? 'scheduled' : 'sent', messageId: 'ses-1' }
      },
    },
    renderTemplate: async (_id, variables, subject) => ({ subject: subject ?? `Hi ${variables.firstName}`, html: `<p>${variables.unsubscribe_url}</p>`, text: 'hi' }),
    contactVariables: async (email) => (email === 'ada@x.co' ? { firstName: 'Ada', unsubscribe_url: 'https://os/u/t' } : {}),
    htmlToText: (html) => html.replace(/<[^>]+>/g, ''),
    limiter: createMemoryRateLimiter({ limit: 100, windowMs: 60_000 }),
    ...over,
  }
  return { d, sent }
}

const parse = (b: unknown) => v1SendSchema.parse(b)

describe('POST /api/v1/emails (Owlery sendEmail)', () => {
  it('sends an email successfully: { id, status }', async () => {
    const { d, sent } = deps()
    await expect(v1SendOne(d, key, parse({ to: 'a@x.co', from: 'hi@k.co', subject: 'Hello', text: 'Hi' }))).resolves.toEqual({ id: 'm1', status: 'sent' })
    expect(sent[0]).toMatchObject({ to: 'a@x.co', from: 'hi@k.co', subject: 'Hello', text: 'Hi', html: '<p>Hi</p>', source: 'api', apiKey: { id: 'k1', name: 'shop' } })
  })

  it('several To, Cc, Bcc, reply-to, headers, attachments and inReplyToId go to the one send path', async () => {
    const { d, sent } = deps()
    await v1SendOne(
      d,
      key,
      parse({
        to: ['A@x.co', 'b@x.co'],
        cc: 'c@x.co',
        bcc: ['d@x.co'],
        replyTo: ['r@x.co'],
        subject: 'Report',
        html: '<b>Hi</b>',
        headers: { 'X-Campaign': 'q4' },
        attachments: [{ filename: 'r.txt', content: Buffer.from('hello').toString('base64') }],
        inReplyToId: '00000000-0000-4000-8000-0000000000aa',
      }),
    )
    expect(sent[0]).toMatchObject({
      to: 'a@x.co',
      moreTo: ['b@x.co'],
      cc: ['c@x.co'],
      bcc: ['d@x.co'],
      replyTo: 'r@x.co',
      text: 'Hi',
      headers: [{ name: 'X-Campaign', value: 'q4' }],
      attachments: [{ filename: 'r.txt', content: 'aGVsbG8=' }],
      inReplyTo: '00000000-0000-4000-8000-0000000000aa',
    })
  })

  it('a template gets the first To contact’s variables (unsubscribe link); the caller’s win; a subject overrides', async () => {
    const { d, sent } = deps()
    await v1SendOne(d, key, parse({ to: 'ada@x.co', templateId: TPL, variables: { firstName: 'Grace' } }))
    expect(sent[0]).toMatchObject({ subject: 'Hi Grace', html: '<p>https://os/u/t</p>', templateId: TPL })
    await v1SendOne(d, key, parse({ to: 'ada@x.co', templateId: TPL, subject: 'Override' }))
    expect(sent[1]!.subject).toBe('Override')
  })

  it('a template that cannot render is the service’s error (422 upstream)', async () => {
    const { d } = deps({
      renderTemplate: async () => {
        throw new TemplateRenderError('Missing variables: firstName.', ['firstName'])
      },
    })
    await expect(v1SendOne(d, key, parse({ to: 'z@x.co', templateId: TPL }))).rejects.toBeInstanceOf(TemplateRenderError)
  })

  it('returns validation errors: no body fields, template with html, too many recipients, reserved headers, bad base64', () => {
    expect(v1SendSchema.safeParse({ to: 'a@x.co' }).success).toBe(false)
    expect(v1SendSchema.safeParse({ to: 'a@x.co', templateId: TPL, html: '<p>x</p>' }).success).toBe(false)
    expect(v1SendSchema.safeParse({ to: 'nope', subject: 's', text: 't' }).success).toBe(false)
    const many = Array.from({ length: 51 }, (_, i) => `p${i}@x.co`)
    expect(v1SendSchema.safeParse({ to: many, subject: 's', text: 't' }).success).toBe(false)
    expect(v1SendSchema.safeParse({ to: 'a@x.co', subject: 's', text: 't', headers: { Subject: 'x' } }).success).toBe(false)
    expect(v1SendSchema.safeParse({ to: 'a@x.co', subject: 's', text: 't', replyTo: ['a@x.co', 'b@x.co'] }).success).toBe(false)
    expect(v1SendSchema.safeParse({ to: 'a@x.co', subject: 's', text: 't', attachments: [{ filename: 'a', content: '***' }] }).success).toBe(false)
    expect(v1SendSchema.safeParse({ to: 'a@x.co', subject: 's', text: 't', unknown: 1 }).success).toBe(false)
    expect(v1BatchSchema.safeParse({ emails: [] }).success).toBe(false)
  })

  it('schedules within 30 days', async () => {
    const { d, sent } = deps()
    const at = new Date(Date.now() + 3_600_000).toISOString()
    await expect(v1SendOne(d, key, parse({ to: 'a@x.co', subject: 's', text: 't', scheduledAt: at }))).resolves.toMatchObject({ status: 'scheduled' })
    expect(sent[0]!.scheduledAt).toEqual(new Date(at))
    expect(v1SendSchema.safeParse({ to: 'a@x.co', subject: 's', text: 't', scheduledAt: new Date(Date.now() + 31 * 86_400_000).toISOString() }).success).toBe(false)
  })

  it('429 over the per-key rate, 503 while mail is not set up', async () => {
    const { d } = deps({ limiter: createMemoryRateLimiter({ limit: 1, windowMs: 60_000 }) })
    await v1SendOne(d, key, parse({ to: 'a@x.co', subject: 's', text: 't' }))
    await expect(v1SendOne(d, key, parse({ to: 'a@x.co', subject: 's', text: 't' }))).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' })
    const off = deps({ mail: { isConfigured: async () => false, send: async () => ({ id: 'x', status: 'sent', messageId: null }) } })
    await expect(v1SendOne(off.d, key, parse({ to: 'a@x.co', subject: 's', text: 't' }))).rejects.toMatchObject({ status: 503 })
  })
})

describe('GET /api/v1/emails/:id (Owlery getEmail)', () => {
  const row = (over: Partial<MessageRow>): MessageRow =>
    ({
      id: 'm1',
      sesMessageId: 'ses',
      source: 'api',
      status: 'delivered',
      fromAddress: 'hi@k.co',
      toAddress: 'a@x.co',
      replyTo: null,
      subject: 'S',
      html: '<p>secret</p>',
      text: 'secret',
      contentStored: true,
      headers: null,
      apiKeyId: 'k1',
      apiKeyName: 'shop',
      templateId: null,
      contactId: null,
      flowId: null,
      scheduledAt: null,
      recipients: null,
      attachments: null,
      inReplyTo: null,
      error: null,
      createdAt: new Date('2026-12-10T10:00:00Z'),
      updatedAt: new Date('2026-12-10T10:00:00Z'),
      ...over,
    }) as MessageRow

  it('shows recipients as arrays and the timeline; the body only for mail sent through the API', () => {
    const out = serializeEmail(row({ recipients: { to: ['a@x.co', 'b@x.co'], cc: ['c@x.co'], bcc: [] } }), [
      { id: 'e', messageId: 'm1', status: 'sent', detail: null, occurredAt: new Date('2026-12-10T10:00:01Z'), createdAt: new Date() },
    ])
    expect(out).toMatchObject({ to: ['a@x.co', 'b@x.co'], cc: ['c@x.co'], html: '<p>secret</p>', events: [{ status: 'sent' }] })
    expect(serializeEmail(row({ source: 'flow' }))).not.toHaveProperty('html')
    expect(serializeEmail(row({ attachments: [{ filename: 'a.pdf', content: '' }] })).attachments).toEqual([{ filename: 'a.pdf' }])
  })
})
