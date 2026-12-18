import { describe, expect, it, vi } from 'vitest'

// Background work (the job-queue tick) runs outside any request: getDb() throws there by design.
// Make a wish reads the company's name from that tick (ctx.install.company.name) for every shared
// wish; the throw stopped all sharing and the makers' status pull (contribute 1.3.0, 2026-12-18).
const getDb = vi.fn(() => {
  throw new Error('getDb() was called outside an active request (missing app DB context)')
})

function journeyQuery(rows: unknown[]) {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: async () => rows,
  }
  return chain
}

const companyDb = vi.fn(() => journeyQuery([{ status: 'done', state: { answers: { company_name: ' Interview GmbH ' } } }]))
let profileName: string | null = 'Kindred Digital Labs'

vi.mock('$lib/server/db', () => ({ getDb, companyDb }))
vi.mock('$lib/server/company/store', () => ({
  dbCompanyProfileStore: () => ({ get: async () => (profileName === null ? null : { name: profileName, logo: null }) }),
}))
vi.mock('../../core-modules/orchestrator/brain', () => ({ WEBSITE_FOUNDING_JOURNEY: { kind: 'website_founding' } }))
vi.mock('../../core-modules/orchestrator/onboarding-context', () => ({ journeyProgressFrom: () => null }))
vi.mock('./overview', () => ({ owleryResultSource: {}, websiteResultSource: () => ({}) }))

const { foundingCompanyName } = await import('./sources')

describe('the company name outside a request (background work)', () => {
  it('reads Settings → Company through companyDb, never getDb', async () => {
    profileName = 'Kindred Digital Labs'
    await expect(foundingCompanyName()).resolves.toBe('Kindred Digital Labs')
    expect(getDb).not.toHaveBeenCalled()
  })

  it('falls to the founding interview’s name through companyDb when Settings has none', async () => {
    profileName = null
    await expect(foundingCompanyName()).resolves.toBe('Interview GmbH')
    expect(getDb).not.toHaveBeenCalled()
    expect(companyDb).toHaveBeenCalled()
  })
})
