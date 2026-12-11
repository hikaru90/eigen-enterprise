import type { EmailPlatform } from './service'
import { describe, expect, it } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { createEmailAudienceTools } from './audience-tools'
import { EMAIL_PLATFORM_DESTRUCTIVE_TOOLS } from './tool-names'

const human: ToolContext = { principal: { id: 'user-1', kind: 'human', roles: ['admin'] }, requestId: 'r' }
const ID = '00000000-0000-4000-8000-000000000001'
const T0 = new Date('2026-12-10T10:00:00Z')

const contact = {
  id: ID,
  listId: ID,
  email: 'ada@x.co',
  firstName: 'Ada',
  lastName: null,
  properties: { plan: 'pro' },
  status: 'pending',
  unsubscribeReason: null,
  token: 'secret-token',
  confirmedAt: null,
  confirmationSentAt: T0,
  createdAt: T0,
  updatedAt: T0,
}
const list = {
  id: ID,
  name: 'News',
  emoji: '🦉',
  description: null,
  fields: ['plan'],
  properties: {},
  doubleOptIn: true,
  publicSignup: false,
  doiFrom: null,
  doiSubject: 'Confirm',
  doiTemplateId: null,
  createdBy: 'u',
  createdAt: T0,
  updatedAt: T0,
  subscribed: 1,
  pending: 1,
  unsubscribed: 0,
  total: 2,
}

function setup() {
  const calls: Array<[string, ...unknown[]]> = []
  const rec = (name: string, ret: unknown = {}) => async (...args: unknown[]) => {
    calls.push([name, ...args])
    return ret
  }
  const fake = {
    rescheduleScheduled: rec('rescheduleScheduled'),
    audience: {
      getFlow: async () => ({ id: ID, name: 'F', status: 'draft', triggerListId: null, parsedGraph: { nodes: [], edges: [] } }),
      enrollments: async () => [{ email: 'ada@x.co', status: 'active', currentNodeId: 'w', waitUntil: T0 }],
      flowLog: async () => [{ event: 'waiting', stepId: 'w', detail: null, createdAt: T0 }],
      getListView: async () => list,
      getList: async () => list,
      duplicateList: rec('duplicateList', { ...list, id: 'copy', name: 'News (copy)' }),
      setDoubleOptInMail: rec('setDoubleOptInMail', { ...list, doiSubject: 'New' }),
      createDoubleOptInTemplate: rec('createDoubleOptInTemplate', { templateId: 't1' }),
      searchContacts: rec('searchContacts', { items: [contact], nextCursor: 'next' }),
      getContact: async (id: string) => (id === ID ? contact : null),
      updateContact: rec('updateContact', { ...contact, status: 'subscribed' }),
      resendConfirmation: rec('resendConfirmation', contact),
      bulkAddContacts: rec('bulkAddContacts', { queued: 2 }),
      bulkRemoveContacts: rec('bulkRemoveContacts', 2),
    },
  } as unknown as EmailPlatform
  const tools = createEmailAudienceTools({ platform: () => fake })
  const run = (name: string, input: unknown) => tools.find((t) => t.name === name)!.handler(human, input)
  return { calls, run, tools }
}

describe('email audience tools (Owlery contact books, contacts, flow canvas)', () => {
  it('reads are free; removing is destructive, mailing people external; every change has an activity sentence', () => {
    for (const t of setup().tools) {
      if (t.auditClass === 'read') continue
      expect(typeof t.activity).toBe('function')
      const mails = t.name === 'email.contact_resend_confirmation' || t.name === 'email.contacts_bulk_add'
      const removes = (EMAIL_PLATFORM_DESTRUCTIVE_TOOLS as readonly string[]).includes(t.name)
      expect(t.approvalRisk).toBe(removes ? 'destructive' : mails ? 'external' : 'internal')
    }
  })

  it('flow_get: the graph, where each person is, and the log', async () => {
    await expect(setup().run('email.flow_get', { id: ID })).resolves.toMatchObject({
      graph: { nodes: [], edges: [] },
      people: [{ email: 'ada@x.co', nodeId: 'w', waitUntil: T0.toISOString() }],
      log: [{ event: 'waiting', nodeId: 'w' }],
    })
  })

  it('list_get and contact_search show fields and properties, never the link token', async () => {
    const { run } = setup()
    await expect(run('email.list_get', { id: ID })).resolves.toMatchObject({
      emoji: '🦉',
      fields: ['plan'],
      confirmationMail: { subject: 'Confirm', templateId: null },
      contactCount: 2,
    })
    const page = await run('email.contact_search', { listId: ID, search: 'ada' })
    expect(page).toMatchObject({ contacts: [{ email: 'ada@x.co', properties: { plan: 'pro' }, subscribed: false }], nextCursor: 'next' })
    expect(JSON.stringify(page)).not.toContain('secret-token')
    await expect(run('email.contact_get', { id: '00000000-0000-4000-8000-000000000009' })).resolves.toEqual({ found: false })
  })

  it('changes call the same service methods the list pages do', async () => {
    const { calls, run } = setup()
    await run('email.list_duplicate', { id: ID })
    await run('email.list_set_confirmation', { listId: ID, subject: 'New' })
    await run('email.list_confirmation_template_create', { listId: ID })
    await run('email.contact_update', { id: ID, properties: { plan: 'team', seats: 3 }, subscribed: true })
    await run('email.contact_resend_confirmation', { id: ID })
    await run('email.contacts_bulk_add', { listId: ID, contacts: [{ email: 'a@x.co', emailConfirmed: true }, { email: 'b@x.co', subscribed: false }] })
    await run('email.contacts_bulk_remove', { listId: ID, emails: ['a@x.co'] })
    await run('email.log_reschedule', { id: ID, at: '2026-12-11T09:00:00Z' })
    expect(calls).toEqual([
      ['duplicateList', ID, 'user-1'],
      // Fields left out stay as they are.
      ['setDoubleOptInMail', ID, { from: null, subject: 'New', templateId: null }],
      ['createDoubleOptInTemplate', ID, 'user-1'],
      ['updateContact', ID, { properties: { plan: 'team', seats: '3' }, subscribed: true }],
      ['resendConfirmation', ID],
      ['bulkAddContacts', ID, [{ email: 'a@x.co', emailConfirmed: true }, { email: 'b@x.co', subscribed: false }]],
      ['bulkRemoveContacts', ID, { emails: ['a@x.co'] }],
      ['rescheduleScheduled', ID, new Date('2026-12-11T09:00:00Z')],
    ])
  })

  it('bulk remove takes ids or emails, not both', async () => {
    await expect(setup().run('email.contacts_bulk_remove', { listId: ID, ids: [ID], emails: ['a@x.co'] })).rejects.toThrow()
  })
})
