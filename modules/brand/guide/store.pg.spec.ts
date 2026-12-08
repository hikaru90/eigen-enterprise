import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { DbGuideStore } from './store'
import { guideSaveSchema } from './types'

/**
 * The guideline store on real Postgres (migration 0254). There is one open guideline per company, so
 * everything runs in a transaction that is rolled back: a guideline already there is neither read nor changed.
 */
const url = process.env.DATABASE_URL?.trim()
const patch = (input: unknown) => guideSaveSchema.parse(input)
class Rollback extends Error {}

describe.skipIf(!url)('DbGuideStore (Postgres)', () => {
  let sql: postgres.Sql
  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
  })
  afterAll(() => sql.end())

  const inTransaction = async (run: (store: DbGuideStore) => Promise<void>) => {
    await drizzle(sql)
      .transaction(async (tx) => {
        const store = new DbGuideStore(async () => tx as unknown as AppDatabase)
        await store.archive('spec')
        await run(store)
        throw new Rollback()
      })
      .catch((err: unknown) => {
        if (!(err instanceof Rollback)) throw err
      })
  }

  it('opens on the first save, merges by field, keeps decisions and reviews, and archives', () =>
    inTransaction(async (store) => {
      expect(await store.open()).toBeNull()
      const first = await store.save(patch({ answers: { name: 'Holm', values: [{ name: 'Craft' }] }, confirmed: { customers: true } }), 'mara')
      const second = await store.save(patch({ answers: { what: 'Kitchens' }, today: { purpose: { text: 'Old', verdict: 'keep' } } }), 'jo')
      expect(second.id).toBe(first.id)
      expect(second.answers).toEqual({ name: 'Holm', values: [{ name: 'Craft' }], what: 'Kitchens' })
      expect(second.confirmed).toEqual(['customers'])

      await store.addReviews(first.id, { 'answer:us': { about: 'x', verdict: 'good', confidence: 0.9 } })
      await store.decide(first.id, { stepId: 'us', answers: { what: 'Kitchens' }, own: 'a', before: 'b', tested: true, by: 'mara' })
      const open = await store.open()
      expect(open!.reviews['answer:us']).toEqual({ about: 'x', verdict: 'good', confidence: 0.9 })
      expect(open!.decisions.us).toMatchObject({ own: 'a', before: 'b', tested: true, by: 'mara' })

      await store.archive('mara')
      expect(await store.open()).toBeNull()
      expect((await store.save(patch({ answers: { name: 'New' } }), 'mara')).answers).toEqual({ name: 'New' })
    }))

  it('gives a picture back byte for byte', () =>
    inTransaction(async (store) => {
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255])
      const id = await store.addPicture({ mime: 'image/png', bytes }, 'mara')
      const back = await store.picture(id)
      expect([back!.mime, ...back!.bytes]).toEqual(['image/png', ...bytes])
    }))
})
