import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import AiCredit from './ai-credit.svelte'

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => undefined) }))

const terms = { paidEur: 10, stepEuros: 5, minEuros: 5, maxEuros: 500 }

describe('ai-credit.svelte', () => {
  it('with SEO data from the same credit: one balance, and what AI and SEO data used on their own lines', async () => {
    render(AiCredit, { credit: { leftEur: 4.6, ...terms, aiUsedEur: 4.4, dataUsedEur: 1 }, isOwner: false })
    await expect.element(page.getByTestId('ai-credit-left')).toHaveTextContent('€4.60 left.')
    const used = page.getByTestId('ai-credit-used')
    await expect.element(used).toHaveTextContent(/AI\s*€4\.40 used/)
    await expect.element(used).toHaveTextContent(/SEO data\s*€1\.00 used/)
  })

  it('without SEO data reported there are no lines', async () => {
    render(AiCredit, { credit: { leftEur: 4.6, ...terms }, isOwner: false })
    await expect.element(page.getByTestId('ai-credit-left')).toHaveTextContent('€4.60 left.')
    expect(page.getByTestId('ai-credit-used').elements()).toHaveLength(0)
  })
})
