import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import AiReplyBudget from './ai-reply-budget.svelte'

describe('ai-reply-budget.svelte', () => {
  it('shows the amount in the overview’s currency and the step limit', async () => {
    render(AiReplyBudget, { budget: { amount: 0.05, currency: 'EUR', maxSteps: 12 } })
    await expect.element(page.getByTestId('ai-reply-budget')).toHaveTextContent('Most one answer may cost')
    await expect.element(page.getByTestId('ai-reply-budget')).toHaveTextContent('at most 12')
    await expect.element(page.getByLabelText('Per answer (EUR)')).toHaveValue(0.05)
  })

  it('says what the save did', async () => {
    render(AiReplyBudget, { budget: { amount: 0.2, currency: 'USD', maxSteps: 12 }, message: 'Saved.' })
    await expect.element(page.getByLabelText('Per answer (USD)')).toHaveValue(0.2)
    await expect.element(page.getByRole('status')).toHaveTextContent('Saved.')
  })
})
