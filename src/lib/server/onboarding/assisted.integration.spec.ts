import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * The website step of assisted onboarding ends for good when the owner skips
 * it (website.skip_founding): the skip is recorded once for the company.
 * Runs against the test database.
 */
const DATABASE_URL = process.env.DATABASE_URL?.trim()

describe.skipIf(!DATABASE_URL)('skipping the website step', () => {
  let operator: postgres.Sql
  let db: typeof import('$lib/server/db')

  beforeAll(async () => {
    db = await import('$lib/server/db')
    operator = postgres(DATABASE_URL!, { max: 1, prepare: false })
    await operator`delete from company_onboarding`
  })

  afterAll(async () => {
    await operator`delete from company_onboarding`
    await operator.end()
    await db.closeAppDbPool()
  })

  it('is recorded once; a second skip keeps the first', async () => {
    const { skipWebsiteFounding, websiteFoundingSkipped } = await import('./assisted')
    const asOwner = <T>(fn: () => Promise<T>) => db.withDbUser('u-owner', fn)
    expect(await asOwner(websiteFoundingSkipped)).toBe(false)
    await asOwner(() => skipWebsiteFounding('u-owner'))
    await asOwner(() => skipWebsiteFounding('u-other'))
    expect(await asOwner(websiteFoundingSkipped)).toBe(true)
    const rows = await operator`select website_skipped_by from company_onboarding`
    expect(rows.map((r) => r.website_skipped_by)).toEqual(['u-owner'])
  })
})
