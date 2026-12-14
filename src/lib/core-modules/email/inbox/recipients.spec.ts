import { describe, expect, it } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { PRIVACY_OFF, privacyOff, privacyView } from '$lib/server/privacy/rule'
import { companyRecipients, suggestRecipients } from './recipients'
import { assignPersonalMailbox } from './service'
import { fixture, message } from './test-fixtures'
import { createInboxTools } from './tools'

/** email.recipient_suggest — the compose form's address autocomplete, as a registry read. */

const noContacts = async () => []

async function setup() {
  const f = fixture()
  const ana = await assignPersonalMailbox(f.deps, 'olga', {
    memberId: 'ana',
    localPart: 'ana.lind',
    domainId: 'd-1',
  })
  const ben = await assignPersonalMailbox(f.deps, 'olga', {
    memberId: 'ben',
    localPart: 'ben',
    domainId: 'd-1',
  })
  return { f, ana, ben }
}

describe('suggestRecipients', () => {
  it('finds members by name and address, prefix matches first', async () => {
    const { f } = await setup()
    const out = await suggestRecipients(f.deps, 'ana', { query: 'ad' }, noContacts, PRIVACY_OFF)
    expect(out[0]).toEqual({ name: 'Adam Admin', address: 'adam@home.example', source: 'member' })
    const byName = await suggestRecipients(f.deps, 'ana', { query: 'lind' }, noContacts, PRIVACY_OFF)
    expect(byName.map((s) => s.address)).toEqual(['ana@home.example'])
  })

  it('offers the contacts it is given and the addresses mailed with, deduplicated case-insensitively', async () => {
    const { f, ana } = await setup()
    await f.store.insertMessage(
      message(ana.id, {
        folder: 'sent',
        from: { name: null, address: 'ana.lind@example.com' },
        to: [{ name: 'Mara Voss', address: 'Mara@Sender.example' }],
        cc: [{ name: null, address: 'kai@partner.example' }],
      }),
    )
    await f.store.insertMessage(
      message(ana.id, { from: { name: 'Mara V.', address: 'mara@sender.example' } }),
    )
    const contacts = async () => [
      { name: 'Mara Voss', address: 'mara@sender.example' },
      { name: 'Ida Kern', address: 'ida@kern.example' },
    ]
    const mara = await suggestRecipients(f.deps, 'ana', { query: 'mara' }, contacts, PRIVACY_OFF)
    expect(mara).toEqual([{ name: 'Mara Voss', address: 'mara@sender.example', source: 'contact' }])
    const kai = await suggestRecipients(f.deps, 'ana', { query: 'kai' }, contacts, PRIVACY_OFF)
    expect(kai).toEqual([{ name: null, address: 'kai@partner.example', source: 'history' }])
    // The mailbox's own address is never suggested from its history.
    expect(await suggestRecipients(f.deps, 'ana', { query: 'ana.lind@' }, contacts, PRIVACY_OFF)).toEqual([])
  })

  it('never reads mail history from mailboxes the caller does not read', async () => {
    const { f, ben } = await setup()
    await f.store.insertMessage(
      message(ben.id, { folder: 'sent', to: [{ name: null, address: 'secret@hidden.example' }] }),
    )
    expect(await suggestRecipients(f.deps, 'ana', { query: 'secret' }, noContacts, PRIVACY_OFF)).toEqual([])
    expect(
      (await suggestRecipients(f.deps, 'ben', { query: 'secret' }, noContacts, PRIVACY_OFF)).map(
        (s) => s.address,
      ),
    ).toEqual(['secret@hidden.example'])
  })

  it('returns nothing for an empty query and honours the limit', async () => {
    const { f } = await setup()
    expect(await suggestRecipients(f.deps, 'ana', { query: '  ' }, noContacts, PRIVACY_OFF)).toEqual([])
    expect(
      await suggestRecipients(f.deps, 'ana', { query: 'home.example', limit: 2 }, noContacts, PRIVACY_OFF),
    ).toHaveLength(2)
  })
})

describe('email.recipient_suggest tool', () => {
  it('passes the caller to the contacts port and returns suggestions', async () => {
    const { f } = await setup()
    const asked: string[] = []
    const tools = createInboxTools({
      inbox: async () => f.deps,
      privacy: privacyOff,
      contacts: (ctx) => async () => {
        asked.push(ctx.principal.id)
        return [{ name: 'Ida Kern', address: 'ida@kern.example' }]
      },
    })
    const tool = tools.find((t) => t.name === 'email.recipient_suggest')!
    expect(tool.auditClass).toBe('read')
    const ctx: ToolContext = {
      principal: { id: 'ana', kind: 'human', roles: ['member'] },
      requestId: 'r',
    }
    expect(await tool.handler(ctx, { query: 'ida' })).toEqual({
      suggestions: [{ name: 'Ida Kern', address: 'ida@kern.example', source: 'contact' }],
    })
    expect(asked).toEqual(['ana'])
    expect(() => tool.inputSchema.parse({ query: 'x', limit: 99 })).toThrow()
  })
})

describe('companyRecipients (send to the whole company)', () => {
  it('lists every person in the company, not AI co-workers, and nothing for a non-member', async () => {
    const f = fixture()
    const base = f.deps.members
    f.deps.members = async () => [
      ...(await base()),
      { id: 'bot', name: 'Helper', email: 'helper@home.example', firstName: null, lastName: null, kind: 'coworker' },
    ]
    const all = await companyRecipients(f.deps, 'ana', PRIVACY_OFF)
    expect(all.map((p) => p.address)).toEqual([
      'olga@home.example',
      'adam@home.example',
      'ana@home.example',
      'ben@home.example',
      'sam@home.example',
    ])
    expect(all[0]).toEqual({ name: 'Olga Owner', address: 'olga@home.example' })
    expect(await companyRecipients(f.deps, 'stranger', PRIVACY_OFF)).toEqual([])
  })
})

describe('privacy mode (phase-privacy-mode.md P3)', () => {
  const labels = { hidden: () => 'Hidden person', unnamed: () => 'Unnamed person' }
  const on = privacyView({ on: true, shownUserIds: ['ana', 'ben'] }, [{ id: 'olga', kind: 'human' }], 'ana', labels)

  it('suggests no colleague (their address is the suggestion); contacts and mail history stay', async () => {
    const { f } = await setup()
    expect((await suggestRecipients(f.deps, 'ana', { query: 'home.example' }, noContacts, on)).filter((s) => s.source === 'member')).toEqual([])
    const contacts = async () => [{ name: 'Ida Kern', address: 'ida@kern.example' }]
    expect(await suggestRecipients(f.deps, 'ana', { query: 'ida' }, contacts, on)).toEqual([
      { name: 'Ida Kern', address: 'ida@kern.example', source: 'contact' },
    ])
  })

  it('refuses the whole-company list loudly instead of showing the addresses', async () => {
    const f = fixture()
    await expect(companyRecipients(f.deps, 'ana', on)).rejects.toMatchObject({ code: 'permission_denied' })
  })
})
