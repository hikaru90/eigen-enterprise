import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import AiCreditBuy from './ai-credit-buy.svelte'

const credit = { leftEur: 0, paidEur: 0, stepEuros: 5, minEuros: 5, maxEuros: 500 }
type Call = { method: string; body: { euros: number; requestId: string } | null }
function hosting(...answers: Array<() => Response | Promise<Response>>) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })
    return (answers.length > 1 ? answers.shift()! : answers[0])()
  })
  return calls
}
afterEach(() => vi.unstubAllGlobals())
const pay = () => page.getByTestId('ai-credit-pay')

describe('ai-credit-buy.svelte', () => {
  it('steps of 5, never below 5; the button says what it charges, and only its click pays', async () => {
    const calls = hosting(() => Response.json({ state: 'paid', credit: { ...credit, leftEur: 15, paidEur: 15 } }))
    const onbought = vi.fn()
    render(AiCreditBuy, { credit, onbought })
    await expect.element(pay()).toHaveTextContent('Pay €10 now')
    await page.getByRole('button', { name: '€5 less' }).click()
    await expect.element(pay()).toHaveTextContent('Pay €5 now')
    await expect.element(page.getByRole('button', { name: '€5 less' })).toBeDisabled()
    await page.getByRole('button', { name: '€5 more' }).click()
    await page.getByRole('button', { name: '€5 more' }).click()
    expect(calls).toEqual([])
    await pay().click()
    await vi.waitFor(() => expect(onbought).toHaveBeenCalledWith(expect.objectContaining({ leftEur: 15 })))
    expect(calls).toHaveLength(1)
    expect(calls[0].body!.euros).toBe(15)
  })

  it('a lost answer is asked for again with the same order; after a decline it is a new one', async () => {
    const calls = hosting(
      () => new Response('', { status: 500 }),
      () => Response.json({ state: 'declined', reason: 'Your card was declined.' }),
      () => Response.json({ state: 'paid', credit: { ...credit, leftEur: 10, paidEur: 10 } }),
    )
    render(AiCreditBuy, { credit, onbought: vi.fn() })
    await pay().click()
    await expect.element(page.getByText(/You won’t be charged twice|you won’t be charged twice/)).toBeInTheDocument()
    await pay().click()
    await expect.element(page.getByText(/nothing was charged.*Your card was declined/)).toBeInTheDocument()
    await pay().click()
    await vi.waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[1].body!.requestId).toBe(calls[0].body!.requestId)
    expect(calls[2].body!.requestId).not.toBe(calls[1].body!.requestId)
  })

  it('the bank wants the owner: a link to Stripe’s page, and the credit arrives by itself', async () => {
    hosting(
      () => Response.json({ state: 'confirm', confirmUrl: 'https://invoice.stripe.com/i/1', credit }),
      () => Response.json({ credit }),
      () => Response.json({ credit: { ...credit, leftEur: 10, paidEur: 10 } }),
    )
    const onbought = vi.fn()
    render(AiCreditBuy, { credit, onbought, pollMs: 20 })
    await pay().click()
    await vi.waitFor(() => expect(onbought).toHaveBeenCalledOnce())
  })
})
