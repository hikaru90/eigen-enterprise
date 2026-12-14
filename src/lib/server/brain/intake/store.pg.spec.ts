import type { BrainItem } from './types'
import { eq, sql as sql_ } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { appDbRole } from '$lib/server/db/tenant-session'
import { markProcessed, nextItemsFor, reportToBrain, brainIntakeStatus, brainFailedItems, brainRequeueFailed } from './port'
import { isSealed } from './seal'
import { claimItemsFor, consumerRates, itemsAwaitingMetaLevel, recordMetaLevel, recordPass, releaseClaims, sealPlainBrainItems, sourceStates } from './store'
import { runMetaLevelPass } from './worker'

/**
 * The intake spine on the test database (plan/phase-brain-wiki.md W1): idempotent per source
 * version, deletions reach both compiler queues, and RLS shows an item only to its audience.
 * Every case runs in a transaction that is rolled back. Needs DATABASE_URL with migrations applied.
 */

const url = process.env.DATABASE_URL?.trim()

class Rollback extends Error {}

describe.skipIf(!url)('brain intake (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const anna = `bi_anna_${tag}`
  const ben = `bi_ben_${tag}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
    // What the intake tick does first: rows other runs left plain (before sealing at rest) are sealed.
    await sealPlainBrainItems(db)
  })

  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: AppDatabase) => Promise<void>): Promise<void> {
    await expect(
      db.transaction(async (tx) => {
        await fn(tx as unknown as AppDatabase)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  }

  const item = (over: Partial<BrainItem> = {}): BrainItem => ({
    sourceModule: 'memory',
    sourceKind: 'document',
    sourceId: `doc_${tag}`,
    version: 10,
    ownerUserId: anna,
    audience: { kind: 'company' },
    title: 'Pricing notes',
    text: 'We charge per seat.',
    occurredAt: new Date('2026-12-01T10:00:00Z'),
    ref: `/m/memory/notes/doc_${tag}`,
    ...over,
  })
  const key = { sourceModule: 'memory', sourceKind: 'document', sourceId: `doc_${tag}` }

  it('records the trace a change was reported in as the item\'s cause; the latest change wins, a repeat changes nothing', async () => {
    await inRolledBackTx(async (tx) => {
      const { runWithTrace } = await import('$lib/server/activity/trace-context')
      const replyA = '4a3b2c1d-0e9f-4a8b-9c7d-6e5f4a3b2c1d'
      const replyB = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b'
      const causeOf = async () => {
        const [row] = await tx.select({ cause: schema.brainItem.causeTraceId }).from(schema.brainItem).where(eq(schema.brainItem.sourceId, `doc_${tag}`))
        return row?.cause ?? null
      }
      await runWithTrace(replyA, () => reportToBrain({ op: 'upsert', item: item() }, tx))
      expect(await causeOf()).toBe(replyA)
      expect((await claimItemsFor(tx, 'graph', 500, undefined, { settleMs: 0 })).find((x) => x.sourceId === `doc_${tag}`)?.causeTraceId).toBe(replyA)
      // The same version again (a reconcile repeating it) is no change: the cause stays.
      await runWithTrace(replyB, () => reportToBrain({ op: 'upsert', item: item() }, tx))
      expect(await causeOf()).toBe(replyA)
      await runWithTrace(replyB, () => reportToBrain({ op: 'upsert', item: item({ version: 11 }) }, tx))
      expect(await causeOf()).toBe(replyB)
      // A change outside any trace (a tick's reconcile) is no reply's: no cause.
      await reportToBrain({ op: 'delete', key, version: 12 }, tx)
      expect(await causeOf()).toBeNull()
    })
  })

  it('a full brain (onlyKnown) takes nothing new, but still follows what it holds and every deletion', async () => {
    await inRolledBackTx(async (tx) => {
      const id = (n: string) => `full_${tag}_${n}`
      for (const n of ['new', 'known', 'gone']) await reportToBrain({ op: 'upsert', item: item({ sourceModule: 'drive', sourceId: id(n) }) }, tx)
      await tx.execute(sql_`
        INSERT INTO brain_content (item_id, item_version, source_module, source_kind, source_id, ref, audience, sealed_text, embedding, tsv, occurred_at, access_keys)
        SELECT id, version, source_module, source_kind, source_id, ref, audience, 'x', array_fill(0.1::real, ARRAY[1536])::vector, ''::tsvector, occurred_at, '{company}'
        FROM brain_item WHERE source_id = ${id('known')}`)
      await reportToBrain({ op: 'delete', key: { sourceModule: 'drive', sourceKind: 'document', sourceId: id('gone') }, version: 11 }, tx)
      const mine = (items: { sourceId: string }[]) => items.map((x) => x.sourceId).filter((x) => x.startsWith(`full_${tag}`)).sort()
      expect(mine(await claimItemsFor(tx, 'graph', 500, undefined, { onlyKnown: true, settleMs: 0 }))).toEqual([id('gone'), id('known')])
      // After an upgrade the waiting item is picked up.
      expect(mine(await claimItemsFor(tx, 'graph', 500, undefined, { settleMs: 0 }))).toEqual([id('new')])
    })
  })

  it('a reported item reaches both compiler queues; the same version again is a no-op, an older one is ignored', async () => {
    await inRolledBackTx(async (tx) => {
      expect(await reportToBrain({ op: 'upsert', item: item() }, tx)).toEqual(['inserted'])
      expect(await reportToBrain({ op: 'upsert', item: item({ title: 'changed' }) }, tx)).toEqual(['unchanged'])
      expect(await reportToBrain({ op: 'upsert', item: item({ version: 9, title: 'old' }) }, tx)).toEqual(['stale'])
      for (const consumer of ['graph', 'wiki'] as const) {
        const queue = (await nextItemsFor(consumer, 500, tx)).filter((q) => q.sourceId === key.sourceId)
        expect(queue).toHaveLength(1)
        expect(queue[0]).toMatchObject({ title: 'Pricing notes', version: 10, audience: { kind: 'company' }, deleted: false })
      }
    })
  })

  // brain.intake_failures (live, 2026-12-03: the reason was only in the server logs).
  it('lists a failed item with its reason and attempts, for its compiler only, never its title or text', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain({ op: 'upsert', item: item() }, tx)
      const [queued] = (await nextItemsFor('graph', 500, tx)).filter((q) => q.sourceId === key.sourceId)
      expect(await markProcessed('graph', queued!.id, queued!.version, { ok: false, error: 'value too long (code 22001)', retry: true }, tx)).toBe(true)
      const graph = (await brainFailedItems({ consumer: 'graph', limit: 200 }, tx)).filter((f) => f.sourceId === key.sourceId)
      expect(graph).toEqual([
        expect.objectContaining({ consumer: 'graph', sourceModule: 'memory', sourceKind: 'document', ref: item().ref, version: 10, attempts: 1, retrying: true, error: 'value too long (code 22001)' }),
      ])
      expect(JSON.stringify(graph)).not.toContain('Pricing notes')
      expect((await brainFailedItems({ consumer: 'wiki', limit: 200 }, tx)).filter((f) => f.sourceId === key.sourceId)).toEqual([])
    })
  })

  // brain.intake_retry (owner, 2026-12-04): an item that failed five times is never tried again on
  // its own; the admin's "Retry failed items" queues it again with fresh attempts, one compiler or both.
  it('requeues failed items with fresh attempts, for one compiler or both', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain({ op: 'upsert', item: item() }, tx)
      for (const consumer of ['graph', 'wiki'] as const) {
        const [queued] = (await nextItemsFor(consumer, 500, tx)).filter((q) => q.sourceId === key.sourceId)
        for (let i = 0; i < 5; i++) await markProcessed(consumer, queued!.id, queued!.version, { ok: false, error: 'boom', retry: true }, tx)
      }
      const mine = async (consumer: 'graph' | 'wiki') => (await brainFailedItems({ consumer, limit: 200 }, tx)).filter((f) => f.sourceId === key.sourceId)
      expect((await mine('graph'))[0]).toMatchObject({ attempts: 5, retrying: false })
      expect(await nextItemsFor('graph', 500, tx).then((q) => q.filter((x) => x.sourceId === key.sourceId))).toEqual([])

      expect(await brainRequeueFailed({ consumer: 'graph' }, tx)).toBeGreaterThanOrEqual(1)
      expect(await mine('graph')).toEqual([])
      expect(await mine('wiki')).toHaveLength(1)
      expect(await nextItemsFor('graph', 500, tx).then((q) => q.filter((x) => x.sourceId === key.sourceId))).toHaveLength(1)

      expect(await brainRequeueFailed({}, tx)).toBeGreaterThanOrEqual(1)
      expect(await mine('wiki')).toEqual([])
    })
  })

  it('markProcessed takes the item off one queue only, and refuses a version that moved on', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain({ op: 'upsert', item: item() }, tx)
      const [q] = (await nextItemsFor('graph', 500, tx)).filter((i) => i.sourceId === key.sourceId)
      expect(await markProcessed('graph', q!.id, 10, { ok: true }, tx)).toBe(true)
      expect((await nextItemsFor('graph', 500, tx)).some((i) => i.id === q!.id)).toBe(false)
      expect((await nextItemsFor('wiki', 500, tx)).some((i) => i.id === q!.id)).toBe(true)

      // A newer version puts it back on the graph queue; finishing the old version is refused.
      expect(await reportToBrain({ op: 'upsert', item: item({ version: 11, text: 'Per seat, yearly.' }) }, tx)).toEqual(['updated'])
      expect(await markProcessed('graph', q!.id, 10, { ok: true }, tx)).toBe(false)
      const again = (await nextItemsFor('graph', 500, tx)).find((i) => i.id === q!.id)
      expect(again).toMatchObject({ version: 11, text: 'Per seat, yearly.' })

      // A transient failure is retried (stays on the queue) and counted.
      expect(await markProcessed('graph', q!.id, 11, { ok: false, error: 'boom', retry: true }, tx)).toBe(true)
      expect((await nextItemsFor('graph', 500, tx)).some((i) => i.id === q!.id)).toBe(true)
    })
  })

  // Owner, 2026-12-10 ("limit retries"): a failure that would fail the same way again (a model reply
  // that failed validation, ran out of budget) ends the item's attempts at once — no paid repeats.
  it('a failure that is not transient is not retried until a new version', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain({ op: 'upsert', item: item() }, tx)
      const [q] = (await nextItemsFor('graph', 500, tx)).filter((i) => i.sourceId === key.sourceId)
      expect(await markProcessed('graph', q!.id, 10, { ok: false, error: 'the model returned no content', retry: false }, tx)).toBe(true)
      expect((await nextItemsFor('graph', 500, tx)).some((i) => i.id === q!.id)).toBe(false)
      expect((await brainFailedItems({ consumer: 'graph', limit: 200 }, tx)).find((f) => f.sourceId === key.sourceId)).toMatchObject({ attempts: 5, retrying: false })
      expect(await reportToBrain({ op: 'upsert', item: item({ version: 11 }) }, tx)).toEqual(['updated'])
      expect((await nextItemsFor('graph', 500, tx)).some((i) => i.id === q!.id)).toBe(true)
    })
  })

  // Owner, 2026-12-10 (cut the brain's cost): a changed item waits BRAIN_SETTLE_MS unchanged before a
  // compiler claims it, so a document saved many times while written is compiled once.
  it('claims a changed item only once it settled; a deletion at once', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain({ op: 'upsert', item: item() }, tx)
      const fresh = await claimItemsFor(tx, 'graph', 500)
      expect(fresh.some((i) => i.sourceId === key.sourceId)).toBe(false)
      expect((await claimItemsFor(tx, 'graph', 500, undefined, { settleMs: 0 })).some((i) => i.sourceId === key.sourceId)).toBe(true)
      await reportToBrain({ op: 'delete', key, version: 11 }, tx)
      expect((await claimItemsFor(tx, 'wiki', 500)).some((i) => i.sourceId === key.sourceId)).toBe(true)
    })
  })

  it('a deletion reaches both queues, empties the text, and an older upsert cannot revive it', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain({ op: 'upsert', item: item() }, tx)
      const [q] = (await nextItemsFor('wiki', 500, tx)).filter((i) => i.sourceId === key.sourceId)
      await markProcessed('wiki', q!.id, 10, { ok: true }, tx)
      await markProcessed('graph', q!.id, 10, { ok: true }, tx)

      expect(await reportToBrain({ op: 'delete', key, version: 12 }, tx)).toEqual(['deleted'])
      for (const consumer of ['graph', 'wiki'] as const) {
        const d = (await nextItemsFor(consumer, 500, tx)).find((i) => i.id === q!.id)
        expect(d).toMatchObject({ deleted: true, version: 12, text: '', title: '' })
      }
      expect(await reportToBrain({ op: 'delete', key, version: 12 }, tx)).toEqual(['unchanged'])
      expect(await reportToBrain({ op: 'upsert', item: item({ version: 11 }) }, tx)).toEqual(['stale'])
      expect(await reportToBrain({ op: 'upsert', item: item({ version: 13 }) }, tx)).toEqual(['updated'])
      expect((await nextItemsFor('wiki', 500, tx)).find((i) => i.id === q!.id)).toMatchObject({ deleted: false, version: 13 })
    })
  })

  it('a delete of an unknown item stores nothing; a malformed report throws before storing', async () => {
    await inRolledBackTx(async (tx) => {
      expect(await reportToBrain({ op: 'delete', key: { ...key, sourceId: `nope_${tag}` }, version: 1 }, tx)).toEqual(['unchanged'])
      await expect(
        reportToBrain([{ op: 'upsert', item: item() }, { op: 'upsert', item: item({ version: -1 }) }], tx),
      ).rejects.toThrow()
      expect((await nextItemsFor('graph', 500, tx)).some((i) => i.sourceId === key.sourceId)).toBe(false)
    })
  })

  it('status counts items and each consumer queue per module and kind', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item({ sourceModule: `t${tag}`.replace(/[^a-z0-9]/g, '') }) },
          { op: 'upsert', item: item({ sourceModule: `t${tag}`.replace(/[^a-z0-9]/g, ''), sourceId: `doc2_${tag}` }) },
          { op: 'delete', key: { ...key, sourceModule: `t${tag}`.replace(/[^a-z0-9]/g, ''), sourceId: `doc2_${tag}` }, version: 11 },
        ],
        tx,
      )
      const row = (await brainIntakeStatus(tx)).find((r) => r.sourceModule === `t${tag}`.replace(/[^a-z0-9]/g, ''))
      expect(row).toEqual({
        sourceModule: `t${tag}`.replace(/[^a-z0-9]/g, ''),
        sourceKind: 'document',
        items: 1,
        deleted: 1,
        consumers: { graph: { pending: 2, processed: 0, failed: 0 }, wiki: { pending: 2, processed: 0, failed: 0 } },
      })
    })
  })

  it('meta level: only live company items await a decision, once per version', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item() },
          { op: 'upsert', item: item({ sourceId: `priv_${tag}`, audience: { kind: 'owner' } }) },
        ],
        tx,
      )
      const awaiting = (await itemsAwaitingMetaLevel(tx, 500)).filter((i) => i.sourceId.endsWith(tag))
      expect(awaiting.map((i) => i.sourceId)).toEqual([key.sourceId])
      await recordMetaLevel(tx, awaiting[0]!.id, 10, 'shared')
      expect((await itemsAwaitingMetaLevel(tx, 500)).some((i) => i.sourceId === key.sourceId)).toBe(false)
      await reportToBrain({ op: 'upsert', item: item({ version: 11 }) }, tx)
      expect((await itemsAwaitingMetaLevel(tx, 500)).some((i) => i.sourceId === key.sourceId)).toBe(true)
    })
  })

  it('the meta-level pass records one shadow decision per company item version and stops at the first failure', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item({ sourceId: `m1_${tag}` }) },
          { op: 'upsert', item: item({ sourceId: `m2_${tag}` }) },
        ],
        tx,
      )
      const asked: string[] = []
      const mine = (ids: string[]) => ids.filter((id) => id.endsWith(tag))
      // A failure ends the pass: nothing after it is asked.
      await runMetaLevelPass(tx, async (i) => {
        asked.push(i.sourceId)
        throw new Error('no provider')
      }, 500)
      expect(asked).toHaveLength(1)
      asked.length = 0
      await runMetaLevelPass(tx, async (i) => {
        asked.push(i.sourceId)
        return i.sourceId.startsWith('m1') ? 'shared' : 'abstract'
      }, 500)
      expect(mine(asked).sort()).toEqual([`m1_${tag}`, `m2_${tag}`])
      const rows = (await tx.execute(
        `select source_id, meta_level, meta_level_version from brain_item where source_id like 'm__${tag}' order by source_id`,
      )) as unknown as Array<{ source_id: string; meta_level: string; meta_level_version: string }>
      expect(rows.map((r) => [r.source_id, r.meta_level, Number(r.meta_level_version)])).toEqual([
        [`m1_${tag}`, 'shared', 10],
        [`m2_${tag}`, 'abstract', 10],
      ])
    })
  })

  it('RLS: a member reads only the items whose audience admits them, and cannot write', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain(
        [
          { op: 'upsert', item: item({ sourceId: `co_${tag}` }) },
          { op: 'upsert', item: item({ sourceId: `own_${tag}`, audience: { kind: 'owner' } }) },
          { op: 'upsert', item: item({ sourceId: `ben_${tag}`, audience: { kind: 'members', userIds: [ben] } }) },
        ],
        tx,
      )
      await tx.execute(`set local role ${appDbRole()}`)
      const seen = async (who: string) => {
        await tx.execute(postgresSet(who))
        const rows = (await tx.execute(
          `select source_id from brain_item where source_id like '%_${tag}' order by source_id`,
        )) as unknown as Array<{ source_id: string }>
        return rows.map((r) => r.source_id)
      }
      expect(await seen(anna)).toEqual([`ben_${tag}`, `co_${tag}`, `own_${tag}`])
      expect(await seen(ben)).toEqual([`ben_${tag}`, `co_${tag}`])
      expect(await seen(`bi_carla_${tag}`)).toEqual([`co_${tag}`])
      expect(await seen('')).toEqual([])
      await tx.execute(postgresSet(anna))
      await expect(tx.execute(`update brain_item set title = 'x' where source_id = 'co_${tag}'`)).resolves.toBeDefined()
      const after = (await tx.execute(`select title from brain_item where source_id = 'co_${tag}'`)) as unknown as Array<{ title: string }>
      // Unchanged: still the sealed title, not the member's 'x'.
      expect(isSealed(after[0]!.title)).toBe(true)
    })
  })
  it('title and text are sealed at rest and opened for the compilers; a plain row from before is sealed by the tick', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain({ op: 'upsert', item: item() }, tx)
      const [raw] = await tx.select().from(schema.brainItem).where(eq(schema.brainItem.sourceId, key.sourceId))
      expect(raw!.title).not.toContain('Pricing')
      expect(raw!.text).not.toContain('per seat')
      expect(isSealed(raw!.text)).toBe(true)
      expect((await nextItemsFor('wiki', 500, tx)).find((q) => q.sourceId === key.sourceId)).toMatchObject({ title: 'Pricing notes', text: 'We charge per seat.' })

      // A row stored plain (W1a) is sealed in place, and then reads as before.
      await tx.update(schema.brainItem).set({ title: 'Old plain', text: 'old text' }).where(eq(schema.brainItem.sourceId, key.sourceId))
      expect(await sealPlainBrainItems(tx)).toBeGreaterThanOrEqual(1)
      const [after] = await tx.select().from(schema.brainItem).where(eq(schema.brainItem.sourceId, key.sourceId))
      expect(isSealed(after!.title) && isSealed(after!.text)).toBe(true)
      expect((await nextItemsFor('wiki', 500, tx)).find((q) => q.sourceId === key.sourceId)).toMatchObject({ title: 'Old plain', text: 'old text' })
      expect(await sealPlainBrainItems(tx)).toBe(0)
    })
  })

  it('sourceStates lists live items and tombstones with version, audience and owner', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain([{ op: 'upsert', item: item() }, { op: 'upsert', item: item({ sourceId: `gone_${tag}`, audience: { kind: 'owner' } }) }], tx)
      await reportToBrain({ op: 'delete', key: { ...key, sourceId: `gone_${tag}` }, version: 11 }, tx)
      const states = await sourceStates(tx, 'memory', 'document')
      expect(states.get(key.sourceId)).toEqual({ version: 10, deleted: false, audience: { kind: 'company' }, ownerUserId: anna })
      expect(states.get(`gone_${tag}`)).toMatchObject({ version: 11, deleted: true })
    })
  })
  it('claims: an item is claimed once until its lease ends, release and markProcessed hand it back, other consumers unaffected', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = (items: { sourceId: string }[]) => items.filter((i) => i.sourceId.startsWith(`claim_${tag}`)).map((i) => i.sourceId).sort()
      for (const n of [1, 2, 3]) await reportToBrain({ op: 'upsert', item: item({ sourceId: `claim_${tag}_${n}` }) }, tx)
      const first = mine(await claimItemsFor(tx, 'graph', 500, undefined, { settleMs: 0 }))
      expect(first).toEqual([`claim_${tag}_1`, `claim_${tag}_2`, `claim_${tag}_3`])
      // A second pass meanwhile gets none of them (no double processing); the wiki's queue is its own.
      expect(mine(await claimItemsFor(tx, 'graph', 500, undefined, { settleMs: 0 }))).toEqual([])
      expect(mine(await claimItemsFor(tx, 'wiki', 500, undefined, { settleMs: 0 }))).toHaveLength(3)
      const claimed = (await nextItemsFor('graph', 500, tx)).filter((i) => i.sourceId.startsWith(`claim_${tag}`))
      const [one, two] = [claimed.find((i) => i.sourceId.endsWith('_1'))!, claimed.find((i) => i.sourceId.endsWith('_2'))!]
      // Released (a pass stopped early): queued again, attempts untouched, not failed.
      await releaseClaims(tx, 'graph', [one.id])
      expect(await brainFailedItems({ consumer: 'graph', limit: 200 }, tx)).not.toContainEqual(expect.objectContaining({ sourceId: one.sourceId }))
      expect(mine(await claimItemsFor(tx, 'graph', 500, undefined, { settleMs: 0 }))).toEqual([`claim_${tag}_1`])
      // A failed item is claimable again once marked (its lease ends with the mark).
      await markProcessed('graph', two.id, two.version, { ok: false, error: 'boom' }, tx)
      expect(mine(await claimItemsFor(tx, 'graph', 500, undefined, { settleMs: 0 }))).toEqual([`claim_${tag}_2`])
    })
  })

  it('claims: an expired lease (a crashed pass) frees the item', async () => {
    await inRolledBackTx(async (tx) => {
      await reportToBrain({ op: 'upsert', item: item({ sourceId: `lease_${tag}` }) }, tx)
      const mine = (items: { sourceId: string }[]) => items.filter((i) => i.sourceId === `lease_${tag}`)
      expect(mine(await claimItemsFor(tx, 'graph', 500, 1))).toHaveLength(1)
      await tx.execute(sql_`select pg_sleep(0.01)`)
      expect(mine(await claimItemsFor(tx, 'graph', 500, undefined, { settleMs: 0 }))).toHaveLength(1)
    })
  })

  it('records passes; the pace leaves out passes that claimed nothing', async () => {
    await inRolledBackTx(async (tx) => {
      await tx.execute(sql_`delete from brain_intake_pass`)
      const at = (s: number) => new Date(Date.UTC(2026, 11, 4, 10, 0, s))
      await recordPass(tx, { consumer: 'graph', startedAt: at(0), finishedAt: at(30), claimed: 40, processed: 38, failed: 2, released: 0, concurrency: 4, stoppedBy: null })
      await recordPass(tx, { consumer: 'graph', startedAt: at(40), finishedAt: at(70), claimed: 40, processed: 10, failed: 0, released: 30, concurrency: 4, stoppedBy: 'rate_limited' })
      await recordPass(tx, { consumer: 'graph', startedAt: at(80), finishedAt: at(81), claimed: 0, processed: 0, failed: 0, released: 0, concurrency: 4, stoppedBy: null })
      const [graph, wiki] = await consumerRates(tx)
      expect(graph).toEqual({ consumer: 'graph', passes: 2, itemsPerPass: 25, itemsPerMinute: 50, concurrency: 4, lastPassAt: at(70).toISOString(), lastStoppedBy: 'rate_limited', lastReleased: 30 })
      expect(wiki).toMatchObject({ consumer: 'wiki', passes: 0, lastStoppedBy: null })
    })
  })
})

function postgresSet(userId: string): string {
  return `select set_config('app.current_user_id', '${userId.replace(/'/g, "''")}', true)`
}
