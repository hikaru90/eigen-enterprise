import postgres from 'postgres'
import { describe, expect, it, vi } from 'vitest'
import { officialTestContext } from '../../contracts/sdk/official/test-kernel'
import { liveRecapDeps } from './live'

/**
 * Recap's data access is its own schema (ctx.data.db(), the module role on mod_recap), never the
 * legacy company-tables path. postgres.js connects lazily, so no query, no database needed.
 */
describe('recap live deps', () => {
  it('build the store on ctx.data.db(), not ctx.data.companyTables()', async () => {
    const own = postgres('postgres://mod_recap@127.0.0.1:1/none', { max: 1 })
    const db = vi.fn(() => own)
    const companyTables = vi.fn(async () => {
      throw new Error('recap must not use the legacy company tables')
    })
    await liveRecapDeps(officialTestContext({ moduleId: 'recap', data: { db, companyTables } }))
    expect(db).toHaveBeenCalledOnce()
    expect(companyTables).not.toHaveBeenCalled()
    await own.end({ timeout: 0 })
  })
})
