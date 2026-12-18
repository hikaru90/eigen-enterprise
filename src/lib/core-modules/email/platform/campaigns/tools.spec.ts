import { wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import type { EmailPlatform } from '../service'
import { EMAIL_PLATFORM_DESTRUCTIVE_TOOLS, EMAIL_PLATFORM_READ_TOOLS, EMAIL_PLATFORM_WRITE_TOOLS } from '../tool-names'
import type { CampaignView } from './service'
import { createEmailCampaignTools } from './tools'

const ID = '0b9e4c1e-0000-4000-8000-000000000001'
const ctx: ToolContext = { principal: { id: 'u1', kind: 'human', roles: ['admin'] }, requestId: 'r1' }
const at = new Date('2026-12-10T12:00:00Z')
const view = {
  id: ID,
  name: 'December',
  status: 'draft',
  templateId: null,
  fromAddress: null,
  replyTo: null,
  subject: null,
  preheader: null,
  scheduledAt: null,
  batchSize: 500,
  batchWindowMinutes: 0,
  sendRate: 10,
  nextBatchAt: null,
  leaseUntil: null,
  startedAt: null,
  finishedAt: null,
  pausedReason: null,
  createdVia: 'agent',
  apiKeyId: null,
  createdBy: 'u1',
  createdAt: at,
  updatedAt: at,
  lists: [],
  templateName: null,
  stats: { total: 0, pending: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, hardBounced: 0, complained: 0, unsubscribed: 0, suppressed: 0, skipped: 0, failed: 0 },
} satisfies CampaignView

function setup() {
  const campaigns = {
    list: vi.fn(async () => [view]),
    get: vi.fn(async () => view),
    recipients: vi.fn(async () => []),
    create: vi.fn(async () => view),
    update: vi.fn(async () => view),
    schedule: vi.fn(async () => ({ ...view, status: 'scheduled' })),
    pause: vi.fn(async () => view),
    resume: vi.fn(async () => view),
    delete: vi.fn(async () => undefined),
  }
  const tools = createEmailCampaignTools(async () => ({ campaigns }) as unknown as EmailPlatform)
  const run = (name: string, input: unknown) => tools.find((t) => t.name === name)!.handler(ctx, input)
  return { campaigns, tools, run }
}

describe('campaign tools (every Campaigns action and read is a registry tool)', () => {
  it('are named in the email module’s tool lists; sending and resuming are external, delete destructive', () => {
    const { tools } = setup()
    for (const t of tools) {
      if (t.auditClass === 'read') {
        expect(EMAIL_PLATFORM_READ_TOOLS as readonly string[]).toContain(t.name)
        continue
      }
      expect(EMAIL_PLATFORM_WRITE_TOOLS as readonly string[]).toContain(t.name)
      expect(typeof t.activity).toBe('function')
      const expected = (EMAIL_PLATFORM_DESTRUCTIVE_TOOLS as readonly string[]).includes(t.name)
        ? 'destructive'
        : t.name === 'email.campaign_schedule' || t.name === 'email.campaign_resume'
          ? 'external'
          : 'internal'
      expect(t.approvalRisk).toBe(expected)
    }
    expect(tools.map((t) => t.name).sort()).toEqual([
      'email.campaign_create',
      'email.campaign_delete',
      'email.campaign_get',
      'email.campaign_list',
      'email.campaign_pause',
      'email.campaign_recipients',
      'email.campaign_resume',
      'email.campaign_schedule',
      'email.campaign_update',
    ])
  })

  it('create maps the tool’s names onto the service and records the agent as the origin', async () => {
    const { run, campaigns } = setup()
    const out = await run('email.campaign_create', { name: 'December', listIds: [ID], from: 'news@kindred.test', sendRate: 5 })
    expect(campaigns.create).toHaveBeenCalledWith(
      { name: 'December', listIds: [ID], fromAddress: 'news@kindred.test', sendRate: 5 },
      { principalId: 'u1', via: 'agent' },
    )
    expect(out).toMatchObject({ id: ID, status: 'draft', createdAt: at.toISOString(), stats: { total: 0 } })
  })

  it('schedule sends now without "at", at a time with it', async () => {
    const { run, campaigns } = setup()
    await run('email.campaign_schedule', { id: ID })
    expect(campaigns.schedule).toHaveBeenLastCalledWith(ID, null, { principalId: 'u1' })
    await run('email.campaign_schedule', { id: ID, at: '2026-12-24T09:00:00+01:00' })
    expect(campaigns.schedule).toHaveBeenLastCalledWith(ID, new Date('2026-12-24T08:00:00Z'), { principalId: 'u1' })
  })

  it('update passes only the fields given; null clears an override', async () => {
    const { run, campaigns } = setup()
    await run('email.campaign_update', { id: ID, preheader: null, batchSize: 50 })
    expect(campaigns.update).toHaveBeenCalledWith(ID, { preheader: null, batchSize: 50 }, { principalId: 'u1' })
  })

  it('recipients filters by status; activity sentences carry no content', async () => {
    const { run, campaigns, tools } = setup()
    await run('email.campaign_recipients', { id: ID, status: 'bounced' }).catch(() => undefined)
    await run('email.campaign_recipients', { id: ID, status: 'failed', limit: 20 })
    expect(campaigns.recipients).toHaveBeenLastCalledWith(ID, { limit: 20, status: 'failed' })
    const create = tools.find((t) => t.name === 'email.campaign_create')!
    expect(wordFact(create.activity!({ name: 'December' }, undefined) as StoredFact, 'en')).toBe('Created the campaign “December”')
  })
})
