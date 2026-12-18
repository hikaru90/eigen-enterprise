import { wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import { describe, expect, it } from 'vitest'
import { interactionLedger, type LedgerStore } from '$lib/server/interactions/ledger'
import { INTERACTIONS_PRIVACY_OFF, interactionsPrivacy, type InteractionsPrivacy } from '$lib/server/interactions/privacy'
import type { InteractionBackfillRun, InteractionKeySummary, InteractionPage, InteractionSummary } from '$lib/server/interactions/types'
import { createInteractionsTools, INTERACTIONS_TOOL_NAMES } from './interactions-tools'
import { MEMBERS_TOOL_NAMES, membersManifest } from './manifest'

/** interactions.*: a member's own switch, the reads every member has, the admins' backfill. */

const at = new Date('2026-12-14T09:00:00Z')

function setup(privacy: InteractionsPrivacy = INTERACTIONS_PRIVACY_OFF) {
  const optedOut = new Set<string>()
  const deleted: string[] = []
  const listed: unknown[] = []
  const keyed: Array<{ keys: unknown; exclude: readonly string[] }> = []
  const store: LedgerStore = {
    upsert: async () => ({ id: 'i1', inserted: true }),
    withdraw: async () => 0,
    deleteMember: async (userId) => (deleted.push(userId), 4),
    optedOutAmong: async (ids) => new Set(ids.filter((id) => optedOut.has(id))),
    setOptedOut: async (userId, out) => {
      const had = optedOut.has(userId)
      if (out) optedOut.add(userId)
      else optedOut.delete(userId)
      return had !== out
    },
    list: async (filter): Promise<InteractionPage> => {
      listed.push(filter)
      return {
        items: [
          {
            id: 'i1',
            sourceModule: 'email',
            sourceKind: 'mail',
            sourceId: 'm1',
            occurredAt: at,
            direction: 'inbound',
            memberUserId: 'ana',
            via: 'ana@kindred.test',
            exchangeId: null,
            participants: [{ address: 'bob@acme.test', role: 'from' }],
          },
        ],
        next: null,
      }
    },
    summarize: async (addresses): Promise<InteractionSummary[]> =>
      addresses.map((address) => ({
        address,
        lastInteractionAt: at,
        nextMeetingAt: null,
        last30Days: 1,
        last90Days: 1,
        inbound: 1,
        outbound: 0,
        internal: 0,
        meetings: 0,
        members: [{ memberUserId: 'ana', count: 1, lastAt: at }],
      })),
    summarizeKeys: async (keys, _now, exclude): Promise<InteractionKeySummary[]> => {
      keyed.push({ keys, exclude })
      return keys.map(({ key }) => ({
        key,
        lastInteractionAt: at,
        nextMeetingAt: null,
        last30Days: 2,
        last90Days: 2,
        inbound: 1,
        outbound: 1,
        internal: 0,
        meetings: 0,
        members: [
          { memberUserId: 'ana', count: 1, lastAt: at },
          { memberUserId: 'ben', count: 1, lastAt: at },
        ],
      }))
    },
  }
  const ledger = interactionLedger({ store, recorded: async () => {} })
  const backfills: Array<{ requestedBy: string; memberUserId: string | null }> = []
  const viewers: Array<string | null> = []
  const run = (memberUserId: string | null): InteractionBackfillRun => ({
    id: `run-${backfills.length}`,
    requestedBy: 'x',
    memberUserId,
    status: 'pending',
    counts: {},
    error: null,
    createdAt: at,
    startedAt: null,
    finishedAt: null,
  })
  const tools = createInteractionsTools({
    ledger: async () => ledger,
    requestBackfill: async (requestedBy, memberUserId) => {
      backfills.push({ requestedBy, memberUserId })
      return run(memberUserId)
    },
    backfillRuns: async (limit) => [{ ...run(null), status: 'done', counts: { email: { mail: 3 } } }].slice(0, limit),
    privacy: async (viewerId) => (viewers.push(viewerId), privacy),
  })
  const tool = (name: string) => tools.find((t) => t.name === name)!
  const ana = { principal: { id: 'ana', kind: 'human' as const, roles: ['member'] }, requestId: 'r' }
  const agent = { principal: { id: 'orchestrator', kind: 'agent' as const, roles: ['agent'] }, requestId: 'r' }
  return { tool, tools, ana, agent, optedOut, deleted, listed, keyed, backfills, viewers }
}

describe('interactions.* tools', () => {
  it('are Members’ tools in their own namespace, every one listed in the manifest', () => {
    const { tools } = setup()
    expect(tools.map((t) => t.name)).toEqual([...INTERACTIONS_TOOL_NAMES])
    for (const t of tools) {
      expect(t.module).toBe('members')
      expect(MEMBERS_TOOL_NAMES).toContain(t.name)
    }
    expect(membersManifest.toolNamespaces).toEqual(['members', 'interactions'])
  })

  it('declares who may run what: the switch and the reads for every member, the backfill for admins', () => {
    const { tool } = setup()
    for (const name of ['interactions.get_my_participation', 'interactions.set_my_participation', 'interactions.list', 'interactions.summary'])
      expect(tool(name).permission.roles).toEqual(['admin', 'member'])
    for (const name of ['interactions.backfill', 'interactions.backfill_status']) expect(tool(name).permission.roles).toEqual(['admin'])
    expect(tool('interactions.set_my_participation')).toMatchObject({ auditClass: 'mutate', approvalRisk: 'internal' })
    expect(wordFact(tool('interactions.set_my_participation').activity!({ included: false }, undefined) as StoredFact, 'en')).toBe('Kept my mailbox and calendar out of the interaction ledger')
    expect(wordFact(tool('interactions.backfill').activity!({}, undefined) as StoredFact, 'en')).toBe('Started filling the interaction ledger from stored mail')
  })

  it('a member keeps their own sources out (what was recorded goes) and lets them in again (their own backfill is queued)', async () => {
    const { tool, ana, deleted, backfills } = setup()
    expect(await tool('interactions.get_my_participation').handler(ana, {})).toEqual({ participation: { included: true } })
    expect(await tool('interactions.set_my_participation').handler(ana, { included: false })).toEqual({
      participation: { included: false },
      removed: 4,
      backfillRunId: null,
    })
    expect(deleted).toEqual(['ana'])
    expect(await tool('interactions.get_my_participation').handler(ana, {})).toEqual({ participation: { included: false } })
    expect(await tool('interactions.set_my_participation').handler(ana, { included: true })).toEqual({
      participation: { included: true },
      removed: 0,
      backfillRunId: 'run-1',
    })
    expect(backfills).toEqual([{ requestedBy: 'ana', memberUserId: 'ana' }])
    // Already in: nothing to fill again.
    await tool('interactions.set_my_participation').handler(ana, { included: true })
    expect(backfills).toHaveLength(1)
  })

  it('refuses the switch for a call that runs as no person', async () => {
    const { tool, agent } = setup()
    await expect(tool('interactions.set_my_participation').handler(agent, { included: false })).rejects.toThrow(/no person/)
    await expect(tool('interactions.get_my_participation').handler(agent, {})).rejects.toThrow(/no person/)
  })

  it('lists and summarises by address with ISO times; a bad address is the caller’s input', async () => {
    const { tool, ana, listed } = setup()
    expect(await tool('interactions.list').handler(ana, { addresses: ['Bob@Acme.test'], kinds: ['mail'], since: '2026-12-01T00:00:00Z', limit: 10 })).toEqual({
      items: [expect.objectContaining({ id: 'i1', occurredAt: '2026-12-14T09:00:00.000Z', memberUserId: 'ana' })],
      next: null,
    })
    expect(listed).toEqual([
      { addresses: ['bob@acme.test'], kinds: ['mail'], since: new Date('2026-12-01T00:00:00Z'), until: null, limit: 10, cursor: null },
    ])
    expect(await tool('interactions.summary').handler(ana, { addresses: ['bob@acme.test'] })).toEqual({
      summaries: [
        {
          address: 'bob@acme.test',
          lastInteractionAt: '2026-12-14T09:00:00.000Z',
          nextMeetingAt: null,
          last30Days: 1,
          last90Days: 1,
          inbound: 1,
          outbound: 0,
          internal: 0,
          meetings: 0,
          members: [{ memberUserId: 'ana', count: 1, lastAt: '2026-12-14T09:00:00.000Z' }],
        },
      ],
    })
    await expect(tool('interactions.list').handler(ana, { addresses: ['nobody'] })).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('privacy mode: a member hidden from the reader talked to no one, and their address is asked about in vain', async () => {
    const { tool, listed, viewers } = setup(interactionsPrivacy(['ana'], ['Ana@Kindred.test']))
    const ben = { principal: { id: 'ben', kind: 'human' as const, roles: ['member'] }, requestId: 'r' }
    // Ana's own interaction with Bob is left out; the totals of Bob's summary stay, Ana is not among who knows him.
    expect(await tool('interactions.list').handler(ben, { addresses: ['bob@acme.test'] })).toEqual({ items: [], next: null })
    expect(await tool('interactions.summary').handler(ben, { addresses: ['bob@acme.test'] })).toEqual({
      summaries: [expect.objectContaining({ address: 'bob@acme.test', inbound: 1, members: [] })],
    })
    // Asking about Ana herself reads as asking about no one: the ledger is not even asked.
    listed.length = 0
    expect(await tool('interactions.list').handler(ben, { addresses: ['ana@kindred.test'] })).toEqual({ items: [], next: null })
    expect(await tool('interactions.summary').handler(ben, { addresses: ['ANA@kindred.test'] })).toEqual({ summaries: [] })
    expect(listed).toEqual([])
    expect(viewers).toEqual(['ben', 'ben', 'ben', 'ben'])
  })

  it('interactions.summary by key: one aggregate per group of addresses and domains; either addresses or keys', async () => {
    const { tool, ana, keyed } = setup()
    expect(await tool('interactions.summary').handler(ana, { keys: [{ key: 'acme', addresses: ['Bob@Acme.test'], domains: ['www.acme.co.uk'] }] })).toEqual({
      summaries: [
        {
          key: 'acme',
          lastInteractionAt: '2026-12-14T09:00:00.000Z',
          nextMeetingAt: null,
          last30Days: 2,
          last90Days: 2,
          inbound: 1,
          outbound: 1,
          internal: 0,
          meetings: 0,
          members: [
            { memberUserId: 'ana', count: 1, lastAt: '2026-12-14T09:00:00.000Z' },
            { memberUserId: 'ben', count: 1, lastAt: '2026-12-14T09:00:00.000Z' },
          ],
        },
      ],
    })
    expect(keyed).toEqual([{ keys: [{ key: 'acme', addresses: ['bob@acme.test'], domains: ['acme.co.uk'] }], exclude: [] }])
    await expect(tool('interactions.summary').handler(ana, { keys: [{ key: 'x', domains: ['gmail.com'] }] })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(Promise.resolve().then(() => tool('interactions.summary').handler(ana, {}))).rejects.toThrow(/either \\?"addresses\\?" or \\?"keys\\?"/)
    await expect(Promise.resolve().then(() => tool('interactions.summary').handler(ana, { addresses: ['bob@acme.test'], keys: [{ key: 'k', addresses: ['bob@acme.test'] }] }))).rejects.toThrow(
      /either \\?"addresses\\?" or \\?"keys\\?"/,
    )
  })

  it('privacy mode by key: a hidden member’s address matches nothing (dropped from a key, excluded from domains), and they are not among who knows them', async () => {
    const { tool, keyed } = setup(interactionsPrivacy(['ana'], ['Ana@Kindred.test']))
    const ben = { principal: { id: 'ben', kind: 'human' as const, roles: ['member'] }, requestId: 'r' }
    const out = (await tool('interactions.summary').handler(ben, {
      keys: [
        { key: 'us', domains: ['kindred.test'], addresses: ['ana@kindred.test'] },
        { key: 'only-ana', addresses: ['ANA@kindred.test'] },
      ],
    })) as { summaries: Array<{ key: string; members: Array<{ memberUserId: string }> }> }
    expect(keyed).toEqual([{ keys: [{ key: 'us', addresses: [], domains: ['kindred.test'] }], exclude: ['ana@kindred.test'] }])
    expect(out.summaries.map((s) => [s.key, s.members.map((m) => m.memberUserId)])).toEqual([['us', ['ben']]])
  })

  it('admins start a company-wide backfill and read its runs', async () => {
    const { tool, backfills } = setup()
    const admin = { principal: { id: 'olga', kind: 'human' as const, roles: ['admin', 'member'] }, requestId: 'r' }
    expect(await tool('interactions.backfill').handler(admin, {})).toMatchObject({ run: { status: 'pending', memberUserId: null, createdAt: '2026-12-14T09:00:00.000Z' } })
    expect(backfills).toEqual([{ requestedBy: 'olga', memberUserId: null }])
    expect(await tool('interactions.backfill_status').handler(admin, {})).toEqual({
      runs: [expect.objectContaining({ status: 'done', counts: { email: { mail: 3 } }, startedAt: null })],
    })
  })
})
