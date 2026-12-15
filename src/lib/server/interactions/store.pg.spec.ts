import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { dbLedgerStore, interactionLedger, type InteractionsRecorded } from './ledger'
import {
  activeBackfillRuns,
  failStaleBackfillRuns,
  finishBackfillRun,
  getBackfillRun,
  insertBackfillRun,
  startBackfillRun,
} from './store'
import type { InteractionReport } from './types'

/**
 * The interaction ledger on the test database (migration 0283): idempotent upserts with their
 * participants replaced, lookups by address in time order with paging, summaries that count one
 * exchange once, withdrawals, the member's opt-out, and backfill runs. Every case runs in a
 * transaction that is rolled back. Needs DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()

class Rollback extends Error {}

describe.skipIf(!url)('interaction ledger (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const ada = `il_ada_${tag}`
  const ben = `il_ben_${tag}`
  const bob = `bob.${tag}@acme.test`
  const now = new Date('2026-12-14T12:00:00Z')
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000)

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
  })

  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: AppDatabase) => Promise<void>): Promise<void> {
    await expect(
      db.transaction(async (tx) => {
        const t = tx as unknown as AppDatabase
        for (const [id, name] of [
          [ada, 'Ada'],
          [ben, 'Ben'],
        ] as const) {
          await t.execute(dsql`INSERT INTO "user" (id, name, email, email_verified) VALUES (${id}, ${name}, ${`${id}@test.invalid`}, true)`)
        }
        await fn(t)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  }

  const ledgerOn = (tx: AppDatabase) => {
    const recorded: InteractionsRecorded[] = []
    return { ledger: interactionLedger({ store: dbLedgerStore(() => tx), recorded: async (e) => void recorded.push(e), now: () => now }), recorded }
  }

  const mail = (sourceId: string, over: Partial<InteractionReport> = {}): InteractionReport => ({
    sourceKind: 'mail',
    sourceId: `${sourceId}_${tag}`,
    occurredAt: daysAgo(1),
    direction: 'inbound',
    memberUserId: ada,
    via: 'ada@kindred.test',
    exchangeId: null,
    participants: [
      { address: bob, role: 'from' },
      { address: 'ada@kindred.test', role: 'to' },
    ],
    ...over,
  })

  it('upserts per source item, replaces its participants and says which rows were new', async () => {
    await inRolledBackTx(async (tx) => {
      const { ledger, recorded } = ledgerOn(tx)
      await ledger.report('email', mail('m1'))
      await ledger.report('email', mail('m1', { participants: [{ address: bob, role: 'from' }, { address: 'ben@kindred.test', role: 'cc' }] }))
      expect(recorded).toHaveLength(1)
      const page = await ledger.list({ addresses: [bob] })
      expect(page.items).toHaveLength(1)
      expect(page.items[0]).toMatchObject({ sourceModule: 'email', sourceKind: 'mail', memberUserId: ada, via: 'ada@kindred.test' })
      expect(page.items[0]!.participants).toEqual([
        { address: 'ben@kindred.test', role: 'cc' },
        { address: bob, role: 'from' },
      ])
      // The old participant is gone with the replaced list.
      expect((await ledger.list({ addresses: ['ada@kindred.test'] })).items).toEqual([])
    })
  })

  it('lists newest first (a future meeting first), filtered by kind and time, page by page', async () => {
    await inRolledBackTx(async (tx) => {
      const { ledger } = ledgerOn(tx)
      await ledger.report('email', [mail('a', { occurredAt: daysAgo(3) }), mail('b', { occurredAt: daysAgo(2) }), mail('c', { occurredAt: daysAgo(1) })])
      await ledger.report('calendar', {
        sourceKind: 'meeting',
        sourceId: `e1_${tag}`,
        occurredAt: new Date(now.getTime() + 2 * 86_400_000),
        direction: 'meeting',
        memberUserId: ben,
        via: null,
        exchangeId: `uid-${tag}`,
        participants: [
          { address: 'ben@kindred.test', role: 'from' },
          { address: bob, role: 'guest' },
        ],
      })
      const first = await ledger.list({ addresses: [bob.toUpperCase()], limit: 2 })
      expect(first.items.map((i) => i.sourceId)).toEqual([`e1_${tag}`, `c_${tag}`])
      expect(first.next).not.toBeNull()
      const second = await ledger.list({ addresses: [bob], limit: 2, cursor: first.next })
      expect(second.items.map((i) => i.sourceId)).toEqual([`b_${tag}`, `a_${tag}`])
      expect(second.next).toBeNull()
      expect((await ledger.list({ addresses: [bob], kinds: ['meeting'] })).items).toHaveLength(1)
      expect((await ledger.list({ addresses: [bob], since: daysAgo(2), until: now })).items.map((i) => i.sourceId)).toEqual([`c_${tag}`, `b_${tag}`])
      await expect(ledger.list({ addresses: [bob], cursor: 'garbage' })).rejects.toThrow(/cursor/)
    })
  })

  it('summarises an address: last and next, 30/90 days, by direction and per member, one exchange counted once', async () => {
    await inRolledBackTx(async (tx) => {
      const { ledger } = ledgerOn(tx)
      await ledger.report('email', [
        // One mail from Bob to Ada and Ben: two rows (two mailboxes), one exchange.
        mail('x-ada', { occurredAt: daysAgo(5), exchangeId: `<x@acme>` }),
        mail('x-ben', { occurredAt: daysAgo(5), exchangeId: `<x@acme>`, memberUserId: ben, via: 'ben@kindred.test' }),
        mail('y', { occurredAt: daysAgo(40), direction: 'outbound' }),
        mail('z', { occurredAt: daysAgo(200), memberUserId: null, via: 'info@kindred.test' }),
      ])
      await ledger.report('calendar', {
        sourceKind: 'meeting',
        sourceId: `next_${tag}`,
        occurredAt: new Date(now.getTime() + 86_400_000),
        direction: 'meeting',
        memberUserId: ada,
        via: null,
        exchangeId: null,
        participants: [{ address: bob, role: 'guest' }],
      })
      const [s] = await ledger.summary([bob])
      expect(s).toEqual({
        address: bob,
        lastInteractionAt: daysAgo(5),
        nextMeetingAt: new Date(now.getTime() + 86_400_000),
        last30Days: 1,
        last90Days: 2,
        inbound: 2,
        outbound: 1,
        internal: 0,
        meetings: 0,
        members: [
          { memberUserId: ada, count: 2, lastAt: daysAgo(5) },
          { memberUserId: ben, count: 1, lastAt: daysAgo(5) },
        ],
      })
      const [none] = await ledger.summary([`nobody.${tag}@acme.test`])
      expect(none).toMatchObject({ lastInteractionAt: null, nextMeetingAt: null, last30Days: 0, members: [] })
    })
  })

  it('summarises per key (CRM): a record’s addresses and its domain with subdomains, each exchange once per key; excluded addresses match nothing', async () => {
    await inRolledBackTx(async (tx) => {
      const { ledger } = ledgerOn(tx)
      const domain = `acme-${tag}.test`
      const jane = `jane@${domain}`
      const joe = `joe@eu.${domain}`
      const lookalike = `x@not${domain}`
      const to = (...addresses: string[]) => addresses.map((address) => ({ address, role: 'to' as const }))
      await ledger.report('email', [
        // One mail to Jane and Joe (both of Acme), seen in Ada's and Ben's mailboxes: one exchange.
        mail('k1-ada', { occurredAt: daysAgo(3), direction: 'outbound', exchangeId: `<k1@kindred>`, participants: [{ address: 'ada@kindred.test', role: 'from' }, ...to(jane, joe)] }),
        mail('k1-ben', { occurredAt: daysAgo(3), direction: 'outbound', exchangeId: `<k1@kindred>`, memberUserId: ben, via: 'ben@kindred.test', participants: [{ address: 'ada@kindred.test', role: 'from' }, ...to(jane, joe)] }),
        mail('k2', { occurredAt: daysAgo(60), participants: [{ address: joe, role: 'from' }, ...to('ada@kindred.test')] }),
        mail('k3', { occurredAt: daysAgo(10), participants: [{ address: lookalike, role: 'from' }, ...to('ada@kindred.test')] }),
      ])
      const [people, company, both] = await ledger.summaryOf([
        { key: 'rec-team', addresses: [jane, joe] },
        { key: 'rec-acme', domains: [`www.${domain}`] },
        { key: 'rec-both', addresses: [jane], domains: [domain] },
      ])
      const acme = {
        lastInteractionAt: daysAgo(3),
        nextMeetingAt: null,
        last30Days: 1,
        last90Days: 2,
        inbound: 1,
        outbound: 1,
        internal: 0,
        meetings: 0,
        members: [
          { memberUserId: ada, count: 2, lastAt: daysAgo(3) },
          { memberUserId: ben, count: 1, lastAt: daysAgo(3) },
        ],
      }
      expect(people).toEqual({ key: 'rec-team', ...acme })
      // The domain covers eu.<domain> and not not<domain>.
      expect(company).toEqual({ key: 'rec-acme', ...acme })
      expect(both).toEqual({ key: 'rec-both', ...acme })

      // Privacy mode's hidden addresses match no key: only the mail Jane was on stays.
      const [hiddenJoe] = await ledger.summaryOf([{ key: 'rec-acme', domains: [domain] }], undefined, { excludeAddresses: [joe] })
      expect(hiddenJoe).toMatchObject({ last90Days: 1, inbound: 0, outbound: 1 })
      // A key nothing matched is an empty aggregate.
      expect((await ledger.summaryOf([{ key: 'none', domains: [`nobody-${tag}.test`] }]))[0]).toMatchObject({ key: 'none', lastInteractionAt: null, last90Days: 0, members: [] })
    })
  })

  it('withdraws by source id, and an opt-out deletes the member’s rows and keeps their reports out', async () => {
    await inRolledBackTx(async (tx) => {
      const { ledger } = ledgerOn(tx)
      await ledger.report('email', [mail('1'), mail('2'), mail('3', { memberUserId: ben })])
      expect(await ledger.withdraw('email', [`1_${tag}`])).toEqual({ removed: 1 })
      expect(await ledger.setParticipation(ada, false)).toEqual({ included: false, changed: true, removed: 1 })
      expect(await ledger.isOptedOut(ada)).toBe(true)
      expect(await ledger.report('email', mail('4'))).toEqual({ stored: 0, skipped: 1 })
      expect((await ledger.list({ addresses: [bob] })).items.map((i) => i.memberUserId)).toEqual([ben])
      expect(await ledger.setParticipation(ada, true)).toEqual({ included: true, changed: true, removed: 0 })
      expect(await ledger.report('email', mail('4'))).toEqual({ stored: 1, skipped: 0 })
    })
  })

  it('records backfill runs: one active per scope, pending → running → done, a stale run failed', async () => {
    await inRolledBackTx(async (tx) => {
      const run = await insertBackfillRun(tx, ada, null)
      expect(run).toMatchObject({ status: 'pending', memberUserId: null, counts: {} })
      expect((await activeBackfillRuns(tx, null, daysAgo(1))).map((r) => r.id)).toContain(run.id)
      expect((await activeBackfillRuns(tx, ben, daysAgo(1))).map((r) => r.id)).not.toContain(run.id)
      expect(await startBackfillRun(tx, run.id)).toBe(true)
      expect(await startBackfillRun(tx, run.id)).toBe(false)
      // Started before the cut-off: the process that ran it is gone.
      expect(await failStaleBackfillRuns(tx, new Date(Date.now() + 60_000))).toBeGreaterThanOrEqual(1)
      expect(await getBackfillRun(tx, run.id)).toMatchObject({ status: 'failed' })
      await finishBackfillRun(tx, run.id, { status: 'done', counts: { email: { mail: 4 } } })
      expect(await getBackfillRun(tx, run.id)).toMatchObject({ status: 'done', counts: { email: { mail: 4 } }, error: null })
    })
  })
})
