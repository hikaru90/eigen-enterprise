import type { GraphExtraction } from './graph/extract'
import { sql as dsql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { markProcessed, nextItemsFor, reportToBrain } from '$lib/server/brain/intake/port'
import type { BrainItem, BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import * as schema from '$lib/server/db/schema'
import { runGraphCompilerPass, type CompilerDeps } from './graph/compiler'
import { pgResolverStore } from './graph/store'
import { bagOfWordsVector } from './graph/testing'
import { sealPlainBrainItems } from './intake/store'
import { brainEmbeddingMap, brainGraphMap, brainOverview, type BrainOverviewRow } from './overview'

/**
 * The brain overview on the test database (owner, 2026-12-04): counts per module and kind for
 * embeddings, graph and wiki; the graph map and the embedding map only show what the reader may
 * read. The test DB is shared with other runs, so counts are compared before and after, inside a
 * rolled-back transaction, under a module name only this run uses.
 */

const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

describe.skipIf(!url)('brain overview (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const tag = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const anna = `bo_anna_${tag}`
  const ben = `bo_ben_${tag}`
  const cara = `bo_cara_${tag}`
  const mod = `ov${tag}`

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema }) as unknown as AppDatabase
    await sealPlainBrainItems(db)
  })
  afterAll(async () => {
    await sql.end()
  })

  async function inRolledBackTx(fn: (tx: AppDatabase) => Promise<void>): Promise<void> {
    const outcome = await db
      .transaction(async (tx) => {
        const t = tx as unknown as AppDatabase
        for (const [id, name] of [
          [anna, 'Anna Berg'],
          [ben, 'Ben Okafor'],
          [cara, 'Cara Lind'],
        ]) {
          await t.execute(dsql`INSERT INTO "user" (id, name, email, email_verified) VALUES (${id}, ${name}, ${`${id}@test.invalid`}, true)`)
        }
        await fn(t)
        throw new Rollback()
      })
      .catch((e: unknown) => e)
    // An assertion inside the transaction surfaces as itself; only a Rollback is the expected end.
    if (!(outcome instanceof Rollback)) throw outcome
  }

  const item = (id: string, over: Partial<BrainItem> = {}): BrainItem => ({
    sourceModule: mod,
    sourceKind: 'note',
    sourceId: `${id}_${tag}`,
    version: 1,
    ownerUserId: anna,
    audience: { kind: 'company' },
    title: `Title ${id}`,
    text: '',
    occurredAt: new Date('2099-01-01T10:00:00Z'),
    ref: `/x/${id}`,
    ...over,
  })

  const extract = async (_payer: string, i: { text: string }): Promise<GraphExtraction> => ({
    entities: [...i.text.matchAll(/\[\[(\w+):([^\]]+)\]\]/g)].map((m) => ({ kind: m[1] as never, name: m[2]! })),
    relations: [...i.text.matchAll(/\{\{([^|]+)\|(\w+)\|([^}]+)\}\}/g)].map((m) => ({ subject: m[1]!, verb: m[2] as never, object: m[3]! })),
  })

  const compilerDeps = (tx: AppDatabase): CompilerDeps => {
    const store = pgResolverStore(tx)
    return {
      db: tx,
      store: { ...store, membersWithoutEntity: async () => [] },
      payerOf: async () => anna,
      embedContent: async (_p, text) => bagOfWordsVector(text),
      embedLabel: async (_p, label) => bagOfWordsVector(label),
      extract,
      same: () => async () => ({ choice: 'different', decisionId: 'd' }),
      seal: async (_i, plain) => `sealed:${plain}`,
      projection: { upsertContent: async () => {}, removeContent: async () => {}, mergeEntity: async () => {} },
      next: async (limit) => (await nextItemsFor('graph', 500, tx)).filter((i) => i.sourceId.endsWith(`_${tag}`)).slice(0, limit),
      mark: (i: BrainQueueItem, r) => markProcessed('graph', i.id, i.version, r, tx),
      release: async () => {},
      record: async () => {},
    }
  }

  const seed = async (tx: AppDatabase) => {
    await reportToBrain(
      [
        { op: 'upsert', item: item('a', { text: `[[project:Orion${tag}]] uses [[product:Atlas${tag}]]. {{Orion${tag}|uses|Atlas${tag}}}` }) },
        { op: 'upsert', item: item('b', { text: `[[project:Orion${tag}]] again` }) },
        { op: 'upsert', item: item('secret', { ownerUserId: ben, audience: { kind: 'owner' }, text: `[[organisation:Hidden${tag}]] deal` }) },
      ],
      tx,
    )
    await runGraphCompilerPass(compilerDeps(tx), { limit: 50 })
    await reportToBrain({ op: 'upsert', item: item('waiting', { sourceKind: 'other', text: 'not compiled yet' }) }, tx)
  }

  it('counts per module and kind: reported, embedded, graph entities, mentions and activity, both queues', async () => {
    await inRolledBackTx(async (tx) => {
      await seed(tx)
      const overview = await brainOverview(tx)
      const note = overview.rows.find((r) => r.sourceModule === mod && r.sourceKind === 'note')
      expect(note).toEqual<BrainOverviewRow>({
        sourceModule: mod,
        sourceKind: 'note',
        items: 3,
        embedded: 3,
        graph: { pending: 0, processed: 3, failed: 0, linkedItems: 3, entities: 3, mentions: 4, activity: 1 },
        wiki: { pending: 3, processed: 0, failed: 0, citedItems: 0, pages: 0, citations: 0 },
      })
      expect(overview.rows.find((r) => r.sourceModule === mod && r.sourceKind === 'other')).toMatchObject({ items: 1, embedded: 0, graph: { pending: 1 } })
      expect(overview.entities.find((e) => e.kind === 'project')!.count).toBeGreaterThanOrEqual(1)
      expect(JSON.stringify(overview)).not.toContain('Title a')
    })
  })

  it('the graph map shows the entities the reader can see mentioned, with their modules and links', async () => {
    await inRolledBackTx(async (tx) => {
      await seed(tx)
      const asCara = await brainGraphMap(tx, { userId: cara }, 300)
      const orion = asCara.nodes.find((n) => n.label === `Orion${tag}`)
      expect(orion).toMatchObject({ kind: 'project', mentions: 2, modules: [mod], member: false })
      const atlas = asCara.nodes.find((n) => n.label === `Atlas${tag}`)!
      expect(asCara.links).toEqual(
        expect.arrayContaining([
          { source: orion!.id, target: atlas.id, verb: 'uses', weight: 1 },
          expect.objectContaining({ verb: null, weight: 1 }),
        ]),
      )
      expect(asCara.nodes.some((n) => n.label === `Hidden${tag}`)).toBe(false)
      expect((await brainGraphMap(tx, { userId: ben }, 300)).nodes.some((n) => n.label === `Hidden${tag}`)).toBe(true)
    })
  })

  it('the embedding map lays out what the reader may read in 2D, titled and linked, and nothing else', async () => {
    await inRolledBackTx(async (tx) => {
      await seed(tx)
      const map = await brainEmbeddingMap(tx, { userId: cara })
      const mine = map.points.filter((p) => p.layer === 'content' && p.module === mod)
      expect(mine.map((p) => p.label).sort()).toEqual(['Title a', 'Title b'])
      expect(mine[0]).toMatchObject({ kind: 'note', href: expect.stringMatching(/^\/x\//) })
      for (const p of map.points) {
        expect(Math.abs(p.x)).toBeLessThanOrEqual(1.000001)
        expect(Math.abs(p.y)).toBeLessThanOrEqual(1.000001)
      }
      expect(map.points.some((p) => p.layer === 'entity' && p.label === `Orion${tag}`)).toBe(true)
      expect(map.totals.content).toBe(map.points.filter((p) => p.layer === 'content').length)
    })
  })
})
