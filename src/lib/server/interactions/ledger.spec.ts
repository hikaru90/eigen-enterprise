import { describe, expect, it } from 'vitest'
import { interactionLedger, type InteractionsRecorded, type LedgerStore } from './ledger'
import type { InteractionReport } from './types'

/** The ledger's door over a fake store: validation, the member's opt-out, events only for new rows. */

function fakeStore() {
  const rows = new Map<string, { id: string; moduleId: string; report: InteractionReport }>()
  const optedOut = new Set<string>()
  const asked: Array<{ keys: Parameters<LedgerStore['summarizeKeys']>[0]; exclude: readonly string[] }> = []
  let seq = 0
  const store: LedgerStore = {
    async upsert(moduleId, report) {
      const key = `${moduleId}/${report.sourceId}`
      const held = rows.get(key)
      const id = held?.id ?? `i${++seq}`
      rows.set(key, { id, moduleId, report })
      return { id, inserted: !held }
    },
    async withdraw(moduleId, ids) {
      let n = 0
      for (const id of ids) if (rows.delete(`${moduleId}/${id}`)) n++
      return n
    },
    async deleteMember(userId) {
      let n = 0
      for (const [k, r] of rows)
        if (r.report.memberUserId === userId) {
          rows.delete(k)
          n++
        }
      return n
    },
    async optedOutAmong(ids) {
      return new Set(ids.filter((id) => optedOut.has(id)))
    },
    async setOptedOut(userId, out) {
      const had = optedOut.has(userId)
      if (out) optedOut.add(userId)
      else optedOut.delete(userId)
      return had !== out
    },
    async list(filter) {
      return { items: [], next: filter.cursor }
    },
    async summarize(addresses) {
      return addresses.map((address) => ({
        address,
        lastInteractionAt: null,
        nextMeetingAt: null,
        last30Days: 0,
        last90Days: 0,
        inbound: 0,
        outbound: 0,
        internal: 0,
        meetings: 0,
        members: [],
      }))
    },
    async summarizeKeys(keys, _now, exclude) {
      asked.push({ keys, exclude })
      return keys.map(({ key }) => ({
        key,
        lastInteractionAt: null,
        nextMeetingAt: null,
        last30Days: 0,
        last90Days: 0,
        inbound: 0,
        outbound: 0,
        internal: 0,
        meetings: 0,
        members: [],
      }))
    },
  }
  return { store, rows, optedOut, asked }
}

function setup() {
  const fake = fakeStore()
  const recorded: InteractionsRecorded[] = []
  const ledger = interactionLedger({ store: fake.store, recorded: async (e) => void recorded.push(e) })
  return { ...fake, recorded, ledger }
}

const mail = (over: Partial<InteractionReport> = {}): InteractionReport => ({
  sourceKind: 'mail',
  sourceId: 'm1',
  occurredAt: new Date('2026-12-10T09:00:00Z'),
  direction: 'inbound',
  memberUserId: 'ada',
  via: 'ada@kindred.test',
  exchangeId: '<abc@acme.test>',
  participants: [
    { address: ' Bob@Acme.TEST ', role: 'from' },
    { address: 'ada@kindred.test', role: 'to' },
  ],
  ...over,
})

describe('interaction ledger: report', () => {
  it('stores a report once per source item, normalises addresses and emits interactions.recorded only for a new row', async () => {
    const { ledger, rows, recorded } = setup()
    expect(await ledger.report('email', mail())).toEqual({ stored: 1, skipped: 0 })
    expect(await ledger.report('email', mail({ direction: 'outbound' }))).toEqual({ stored: 1, skipped: 0 })
    expect(rows.size).toBe(1)
    expect([...rows.values()][0]!.report.direction).toBe('outbound')
    expect([...rows.values()][0]!.report.participants).toEqual([
      { address: 'bob@acme.test', role: 'from' },
      { address: 'ada@kindred.test', role: 'to' },
    ])
    expect(recorded).toEqual([
      {
        id: 'i1',
        sourceModule: 'email',
        kind: 'mail',
        direction: 'inbound',
        occurredAt: '2026-12-10T09:00:00.000Z',
        addresses: ['bob@acme.test', 'ada@kindred.test'],
      },
    ])
  })

  it('stores a backfill’s reports without interactions.recorded: what already happened wakes no one', async () => {
    const { ledger, rows, recorded } = setup()
    expect(await ledger.report('email', [mail(), mail({ sourceId: 'm2' })], { backfill: true })).toEqual({ stored: 2, skipped: 0 })
    expect(rows.size).toBe(2)
    expect(recorded).toEqual([])
  })

  it('keeps one source id per module apart from another module’s', async () => {
    const { ledger, rows } = setup()
    await ledger.report('email', mail())
    await ledger.report('calls', mail({ sourceKind: 'call', direction: 'inbound' }))
    expect(rows.size).toBe(2)
  })

  it('refuses a malformed batch before storing any of it', async () => {
    const { ledger, rows } = setup()
    await expect(ledger.report('email', [mail({ sourceId: 'ok' }), mail({ participants: [{ address: 'not an address', role: 'to' }] })])).rejects.toThrow()
    await expect(ledger.report('email', mail({ participants: [] }))).rejects.toThrow()
    // Content has no field: a subject is refused, never stored.
    await expect(ledger.report('email', { ...mail(), subject: 'Pricing' } as InteractionReport)).rejects.toThrow()
    // A meeting is reported as a meeting, and only a meeting.
    await expect(ledger.report('calendar', mail({ sourceKind: 'meeting', direction: 'inbound' }))).rejects.toThrow()
    await expect(ledger.report('email', mail({ direction: 'meeting' }))).rejects.toThrow()
    expect(rows.size).toBe(0)
  })

  it('skips the reports of a member who keeps their own sources out; a shared mailbox (no member) is always stored', async () => {
    const { ledger, rows, recorded } = setup()
    await ledger.setParticipation('ada', false)
    expect(await ledger.report('email', [mail(), mail({ sourceId: 'm2', memberUserId: null, via: 'info@kindred.test' })])).toEqual({ stored: 1, skipped: 1 })
    expect([...rows.values()].map((r) => r.report.sourceId)).toEqual(['m2'])
    expect(recorded.map((e) => e.id)).toEqual(['i1'])
  })
})

describe('interaction ledger: withdraw and participation', () => {
  it('withdraws a module’s rows by source id', async () => {
    const { ledger, rows } = setup()
    await ledger.report('email', [mail(), mail({ sourceId: 'm2' })])
    expect(await ledger.withdraw('email', 'm1')).toEqual({ removed: 1 })
    expect(await ledger.withdraw('calls', ['m2'])).toEqual({ removed: 0 })
    expect(await ledger.withdraw('email', ['m2', 'gone'])).toEqual({ removed: 1 })
    expect(rows.size).toBe(0)
  })

  it('opting out deletes what was stored of the member; opting in again stores from then on', async () => {
    const { ledger, rows } = setup()
    await ledger.report('email', [mail(), mail({ sourceId: 'm2', memberUserId: 'ben' })])
    expect(await ledger.participation('ada')).toEqual({ included: true })
    expect(await ledger.setParticipation('ada', false)).toEqual({ included: false, changed: true, removed: 1 })
    expect(await ledger.participation('ada')).toEqual({ included: false })
    expect([...rows.values()].map((r) => r.report.memberUserId)).toEqual(['ben'])
    expect(await ledger.setParticipation('ada', false)).toEqual({ included: false, changed: false, removed: 0 })
    expect(await ledger.setParticipation('ada', true)).toEqual({ included: true, changed: true, removed: 0 })
    expect(await ledger.report('email', mail({ sourceId: 'm3' }))).toEqual({ stored: 1, skipped: 0 })
  })
})

describe('interaction ledger: reads', () => {
  it('normalises the asked addresses and refuses none, a non-address or a wrong limit', async () => {
    const { ledger } = setup()
    expect((await ledger.summary([' Bob@Acme.test', 'bob@acme.test'])).map((s) => s.address)).toEqual(['bob@acme.test'])
    await expect(ledger.summary([])).rejects.toThrow(/at least one/)
    await expect(ledger.list({ addresses: ['nobody'] })).rejects.toThrow(/not an email address/)
    await expect(ledger.list({ addresses: ['bob@acme.test'], limit: 0 })).rejects.toThrow(/limit/)
    await expect(ledger.list({ addresses: ['bob@acme.test'], limit: 201 })).rejects.toThrow(/limit/)
    await expect(ledger.list({ addresses: Array.from({ length: 201 }, (_, i) => `p${i}@acme.test`) })).rejects.toThrow(/At most/)
  })
})

describe('interaction ledger: one aggregate per key (summaryOf, CRM)', () => {
  it('checks the keys: addresses normalised, domains to their registrable domain, both deduplicated; the store gets them in order', async () => {
    const { store, asked } = fakeStore()
    const keyed = interactionLedger({ store, recorded: async () => {} })
    const out = await keyed.summaryOf([
      { key: 'rec-bob', addresses: [' Bob@Acme.test', 'bob@acme.test', 'bob.stone@acme.test'] },
      { key: 'rec-acme', domains: ['https://www.Acme.co.uk/about', 'acme.co.uk', 'jane@mail.acme.de'], addresses: ['info@acme.co.uk'] },
    ])
    expect(out.map((s) => s.key)).toEqual(['rec-bob', 'rec-acme'])
    expect(asked).toEqual([
      {
        keys: [
          { key: 'rec-bob', addresses: ['bob@acme.test', 'bob.stone@acme.test'], domains: [] },
          { key: 'rec-acme', addresses: ['info@acme.co.uk'], domains: ['acme.co.uk', 'acme.de'] },
        ],
        exclude: [],
      },
    ])
    await keyed.summaryOf([{ key: 'k', addresses: ['a@acme.test'] }], undefined, { excludeAddresses: ['hidden@kindred.test'] })
    expect(asked.at(-1)!.exclude).toEqual(['hidden@kindred.test'])
  })

  it('refuses no key, a key twice, an empty key, a key with nothing to match, a non-address, a non-domain, a free-mail domain, too many', async () => {
    const ledger = interactionLedger({ store: fakeStore().store, recorded: async () => {} })
    await expect(ledger.summaryOf([])).rejects.toThrow(/at least one key/)
    await expect(ledger.summaryOf([{ key: 'a', addresses: ['x@acme.test'] }, { key: 'a', addresses: ['y@acme.test'] }])).rejects.toThrow(/asked twice/)
    await expect(ledger.summaryOf([{ key: '', addresses: ['x@acme.test'] }])).rejects.toThrow(/1–200 characters/)
    await expect(ledger.summaryOf([{ key: 'a' }])).rejects.toThrow(/names no address and no domain/)
    await expect(ledger.summaryOf([{ key: 'a', addresses: ['nobody'] }])).rejects.toThrow(/not an email address/)
    await expect(ledger.summaryOf([{ key: 'a', domains: ['not a domain'] }])).rejects.toThrow(/not a domain/)
    await expect(ledger.summaryOf([{ key: 'a', domains: ['GMAIL.com'] }])).rejects.toThrow(/free-mail/)
    await expect(ledger.summaryOf(Array.from({ length: 201 }, (_, i) => ({ key: `k${i}`, addresses: ['x@acme.test'] })))).rejects.toThrow(/At most 200 keys/)
    await expect(ledger.summaryOf(Array.from({ length: 3 }, (_, i) => ({ key: `k${i}`, addresses: Array.from({ length: 700 }, (_, j) => `p${j}@acme.test`) })))).rejects.toThrow(/At most 2000/)
  })
})
