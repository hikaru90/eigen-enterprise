import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import AiMonthlyLimit from './ai-monthly-limit.svelte'

const view = { resetsAt: '2027-01-01T00:00:00.000Z', spentEur: 0 }

describe('ai-monthly-limit.svelte', () => {
  it('on a hosted plan without a budget: AI is off, and an amount switches it on', async () => {
    render(AiMonthlyLimit, { limit: { ...view, limitEur: null, budgetRequired: true }, spentEur: 0 })
    await expect.element(page.getByTestId('ai-monthly-limit')).toHaveTextContent('Without an amount AI stays off and costs nothing')
    await expect.element(page.getByTestId('ai-monthly-limit-spent')).toHaveTextContent('AI is off. Enter an amount to switch it on.')
  })

  it('with a budget, and on a server without a plan, it shows what was spent', async () => {
    const r = render(AiMonthlyLimit, { limit: { ...view, limitEur: 5, budgetRequired: true }, spentEur: 1.2 })
    await expect.element(page.getByTestId('ai-monthly-limit-spent')).toHaveTextContent('This month so far: €1.20.')
    r.unmount()
    render(AiMonthlyLimit, { limit: { ...view, limitEur: null, budgetRequired: false }, spentEur: 1.2 })
    await expect.element(page.getByTestId('ai-monthly-limit')).toHaveTextContent('Leave it empty for no limit')
    await expect.element(page.getByTestId('ai-monthly-limit-spent')).toHaveTextContent('This month so far: €1.20.')
  })
})
