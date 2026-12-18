import { wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import type { EmailPlatform } from './service'
import { describe, expect, it } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { emailManifest } from '../manifest'
import { EMAIL_PLATFORM_DESTRUCTIVE_TOOLS, EMAIL_PLATFORM_READ_TOOLS, EMAIL_PLATFORM_WRITE_TOOLS } from './tool-names'
import { createEmailPlatformTools } from './tools'

const ctx: ToolContext = { principal: { id: 'agent-1', kind: 'agent', roles: ['agent'] }, requestId: 'r' }

const message = {
  id: '00000000-0000-4000-8000-000000000001',
  toAddress: 'a@x.co',
  fromAddress: 'hello@kindred.test',
  subject: 'Hi',
  source: 'api',
  status: 'delivered',
  error: null,
  html: '<p>SECRET BODY</p>',
  text: 'SECRET BODY',
  createdAt: new Date('2026-11-04T12:00:00Z'),
}

const fake = {
  store: {
    listMessages: async () => [message],
    getMessage: async () => message,
    events: async () => [{ status: 'delivered', occurredAt: new Date('2026-11-04T12:00:05Z'), detail: {} }],
    listSuppressions: async () => [],
    suppressionPage: async () => ({ rows: [], total: 0 }),
  },
  addDomain: async (name: string) => ({ id: 'd1', name, status: 'PENDING', records: [] }),
} as unknown as EmailPlatform

const tools = createEmailPlatformTools({ platform: () => fake })
const tool = (name: string) => tools.find((t) => t.name === name)!

const WEBHOOK_EXTERNAL = ['email.webhook_create', 'email.webhook_update', 'email.webhook_test', 'email.webhook_retry']

describe('email platform tools', () => {
  it('are all in the manifest; reads are read, changes declare a risk and an activity', () => {
    expect(tools.map((t) => t.name).sort()).toEqual([...EMAIL_PLATFORM_READ_TOOLS, ...EMAIL_PLATFORM_WRITE_TOOLS].sort())
    for (const t of tools) expect(emailManifest.tools).toContain(t.name)
    for (const name of EMAIL_PLATFORM_READ_TOOLS) expect(tool(name).auditClass).toBe('read')
    for (const name of EMAIL_PLATFORM_WRITE_TOOLS) {
      const sends = name === 'email.send_template'
      expect(tool(name).auditClass).toBe(sends ? 'external' : 'mutate')
      const removes = (EMAIL_PLATFORM_DESTRUCTIVE_TOOLS as readonly string[]).includes(name)
      // Starting a flow, sending or resuming a campaign mails the people on its lists: external like a send; a
      // webhook posts company mail events to another system (create, change, test, retry). Resending a
      // confirmation and a bulk add (double-opt-in lists) mail people too.
      const mailsPeople =
        sends ||
        name === 'email.flow_set_status' ||
        name === 'email.campaign_schedule' ||
        name === 'email.campaign_resume' ||
        name === 'email.contact_resend_confirmation' ||
        name === 'email.contacts_bulk_add' ||
        WEBHOOK_EXTERNAL.includes(name)
      expect(tool(name).approvalRisk).toBe(mailsPeople ? 'external' : removes ? 'destructive' : 'internal')
      expect(typeof tool(name).activity).toBe('function')
    }
  })

  it('the log tools never return a message body', async () => {
    const list = await tool('email.log_list').handler(ctx, { limit: 5 })
    const one = await tool('email.log_get').handler(ctx, { id: message.id })
    expect(JSON.stringify([list, one])).not.toContain('SECRET BODY')
    expect(one).toMatchObject({ found: true, status: 'delivered', timeline: [{ status: 'delivered' }] })
  })

  it('activity sentences name the address, nothing else', () => {
    expect(wordFact(tool('email.suppression_add').activity!({ email: 'a@x.co' }, undefined) as StoredFact, 'en')).toBe('Suppressed a@x.co')
    expect(wordFact(tool('email.domain_add').activity!({ domain: 'kindred.com' }, undefined) as StoredFact, 'en')).toBe('Added the sender domain kindred.com')
  })

  it('domain_add returns the DNS records to publish', async () => {
    await expect(tool('email.domain_add').handler(ctx, { domain: 'kindred.com' })).resolves.toMatchObject({ name: 'kindred.com', records: [] })
  })
})
