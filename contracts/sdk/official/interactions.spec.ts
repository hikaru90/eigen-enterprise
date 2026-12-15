import { describe, expect, it } from 'vitest'
import type { OfficialModuleContext } from './module'
import { interactionsOf, normalizeInteractionAddress, parseInteractionReport, type InteractionReport, type WithInteractions } from './interactions'
import { normalizeDomain } from './hostname'
import { memoryInteractions } from './test-kernel'

/** The ledger's door as a module sees it: the report schema, the address rule, the in-memory double. */

const now = new Date('2026-12-14T12:00:00Z')
const day = 86_400_000

const meeting = (over: Partial<InteractionReport> = {}): InteractionReport => ({
  sourceKind: 'meeting',
  sourceId: 'evt-1',
  occurredAt: new Date(now.getTime() + day),
  direction: 'meeting',
  memberUserId: 'ada',
  via: 'ada@kindred.test',
  exchangeId: 'uid-1@kindred.test',
  participants: [
    { address: 'ada@kindred.test', role: 'from' },
    { address: 'Bob@Acme.test', role: 'guest' },
    { address: 'bob@acme.test', role: 'guest' },
  ],
  ...over,
})

describe('interaction report schema', () => {
  it('normalises addresses and drops a repeated address in the same role', () => {
    expect(parseInteractionReport(meeting()).participants).toEqual([
      { address: 'ada@kindred.test', role: 'from' },
      { address: 'bob@acme.test', role: 'guest' },
    ])
  })

  it('takes only an address with one @ and text on both sides', () => {
    expect(normalizeInteractionAddress('  Ada@Kindred.TEST ')).toBe('ada@kindred.test')
    for (const bad of ['', 'ada', '@kindred.test', 'ada@', 'a@b@c', 'ada lovelace@kindred.test']) expect(normalizeInteractionAddress(bad)).toBeNull()
  })

  it('refuses content, an unknown kind or role, and a meeting that is not reported as one', () => {
    expect(() => parseInteractionReport({ ...meeting(), title: 'Pricing call' })).toThrow()
    expect(() => parseInteractionReport(meeting({ sourceKind: 'fax' as never }))).toThrow()
    expect(() => parseInteractionReport(meeting({ participants: [{ address: 'bob@acme.test', role: 'bcc' as never }] }))).toThrow()
    expect(() => parseInteractionReport(meeting({ direction: 'inbound' }))).toThrow()
  })
})

describe('interactionsOf(ctx) over the in-memory ledger', () => {
  const ctxWith = (moduleId: string, host: WithInteractions['interactions']) =>
    ({ moduleId, interactions: host }) as unknown as OfficialModuleContext

  it('binds the module id: reports upsert per source id, withdraw removes, an opted-out member is skipped', async () => {
    const host = memoryInteractions()
    const calendar = interactionsOf(ctxWith('calendar', host))
    expect(await calendar.report(meeting())).toEqual({ stored: 1, skipped: 0 })
    expect(await calendar.report(meeting({ occurredAt: new Date(now.getTime() + 2 * day) }))).toEqual({ stored: 1, skipped: 0 })
    expect([...host.rows.values()].map((r) => [r.sourceModule, r.sourceId])).toEqual([['calendar', 'evt-1']])
    expect(host.recorded).toHaveLength(1)
    host.optOut('ada')
    expect(host.rows.size).toBe(0)
    expect(await calendar.isOptedOut('ada')).toBe(true)
    expect(await calendar.report(meeting({ sourceId: 'evt-2' }))).toEqual({ stored: 0, skipped: 1 })
    expect(await calendar.report(meeting({ sourceId: 'evt-3', memberUserId: 'ben' }))).toEqual({ stored: 1, skipped: 0 })
    expect(await calendar.withdraw('evt-3')).toEqual({ removed: 1 })
  })

  it('summarises: the next meeting, counts of exchanges (one exchange in two calendars once) and per member', async () => {
    const host = memoryInteractions()
    const calendar = interactionsOf(ctxWith('calendar', host))
    const calls = interactionsOf(ctxWith('calls', host))
    await calendar.report([
      meeting({ sourceId: 'past-ada', occurredAt: new Date(now.getTime() - 3 * day) }),
      meeting({ sourceId: 'past-ben', occurredAt: new Date(now.getTime() - 3 * day), memberUserId: 'ben', via: 'ben@kindred.test' }),
      meeting({ sourceId: 'next', exchangeId: 'uid-2@kindred.test' }),
    ])
    await calls.report({
      sourceKind: 'call',
      sourceId: 'call-1',
      occurredAt: new Date(now.getTime() - 60 * day),
      direction: 'outbound',
      memberUserId: 'ada',
      via: null,
      exchangeId: 'call-1',
      participants: [{ address: 'bob@acme.test', role: 'guest' }],
    })
    const [bob] = await calendar.summary(['BOB@acme.test'], now)
    expect(bob).toEqual({
      address: 'bob@acme.test',
      lastInteractionAt: new Date(now.getTime() - 3 * day),
      nextMeetingAt: new Date(now.getTime() + day),
      last30Days: 1,
      last90Days: 2,
      inbound: 0,
      outbound: 1,
      internal: 0,
      meetings: 1,
      members: [
        { memberUserId: 'ada', count: 2, lastAt: new Date(now.getTime() - 3 * day) },
        { memberUserId: 'ben', count: 1, lastAt: new Date(now.getTime() - 3 * day) },
      ],
    })
    const page = await calls.list({ addresses: ['bob@acme.test'], limit: 2 })
    expect(page.items.map((i) => i.sourceId)).toEqual(['next', 'past-ben'])
    expect((await calls.list({ addresses: ['bob@acme.test'], limit: 2, cursor: page.next })).items.map((i) => i.sourceId)).toEqual(['past-ada', 'call-1'])
  })

  it('summaryOf (CRM): one aggregate per key over its addresses and domains (subdomains too), each exchange once per key', async () => {
    const host = memoryInteractions({ normalizeDomain })
    const email = interactionsOf(ctxWith('email', host))
    const mail = (sourceId: string, memberUserId: string, to: string[], daysAgo: number): InteractionReport => ({
      sourceKind: 'mail',
      sourceId,
      occurredAt: new Date(now.getTime() - daysAgo * day),
      direction: 'outbound',
      memberUserId,
      via: `${memberUserId}@kindred.test`,
      exchangeId: `<${sourceId.split('-')[0]}@kindred.test>`,
      participants: [{ address: `${memberUserId}@kindred.test`, role: 'from' }, ...to.map((address) => ({ address, role: 'to' as const }))],
    })
    // One mail to Jane and Joe at Acme in Ada's and Ben's mailboxes; one to a look-alike domain.
    await email.report([
      mail('m1-ada', 'ada', ['jane@acme.de', 'joe@eu.acme.de'], 2),
      mail('m1-ben', 'ben', ['jane@acme.de', 'joe@eu.acme.de'], 2),
      mail('m2-ada', 'ada', ['x@notacme.de'], 1),
    ])
    const [team, company] = await email.summaryOf(
      [
        { key: 'rec-team', addresses: ['Jane@Acme.de', 'joe@eu.acme.de'] },
        { key: 'rec-acme', domains: ['https://www.acme.de/'] },
      ],
      now,
    )
    const expected = {
      lastInteractionAt: new Date(now.getTime() - 2 * day),
      nextMeetingAt: null,
      last30Days: 1,
      last90Days: 1,
      inbound: 0,
      outbound: 1,
      internal: 0,
      meetings: 0,
      members: [
        { memberUserId: 'ada', count: 1, lastAt: new Date(now.getTime() - 2 * day) },
        { memberUserId: 'ben', count: 1, lastAt: new Date(now.getTime() - 2 * day) },
      ],
    }
    expect(team).toEqual({ key: 'rec-team', ...expected })
    expect(company).toEqual({ key: 'rec-acme', ...expected })
    await expect(email.summaryOf([{ key: 'x', domains: ['gmail.com'] }])).rejects.toThrow(/free-mail/)
    await expect(email.summaryOf([{ key: 'x' }])).rejects.toThrow(/names no address and no domain/)
    await expect(interactionsOf(ctxWith('email', memoryInteractions())).summaryOf([{ key: 'x', domains: ['acme.de'] }])).rejects.toThrow(/normalizeDomain/)
  })

  it('fails loud on a context without the ledger', () => {
    expect(() => interactionsOf({ moduleId: 'calendar' } as unknown as OfficialModuleContext)).toThrow(/no interaction ledger/)
  })
})
