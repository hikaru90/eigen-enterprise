import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import ConversationSearch from './conversation-search.svelte'

const hit = (id: string, body: string, match: 'keyword' | 'semantic' | 'both', parentId: string | null = null) => ({
  message: { id, parentId, authorName: 'Bea Member', body, createdAt: '2026-11-30T10:00:00.000Z' },
  match,
})

describe('conversation-search.svelte', () => {
  it('searches the typed words, lists the hits, and jumps to the picked one', async () => {
    const search = vi.fn(async () => ({ hits: [hit('m1', 'the invoice is late', 'both'), hit('m2', 'billing chases', 'semantic', 'p1')], partial: false }))
    const onjump = vi.fn()
    render(ConversationSearch, { search, onjump, label: 'Carl' })
    await page.getByRole('button', { name: 'Search in Carl' }).click()
    await page.getByTestId('messages-search-input').fill('invoice')
    await page.getByTestId('messages-search-input').element().closest('form')!.requestSubmit()
    await expect.element(page.getByTestId('messages-search-hits')).toBeVisible()
    expect(search).toHaveBeenCalledWith('invoice')
    await expect.element(page.getByText('Similar in meaning')).toBeVisible()
    await page.getByText('billing chases').click()
    expect(onjump).toHaveBeenCalledWith(hit('m2', 'billing chases', 'semantic', 'p1'))
    await expect.element(page.getByTestId('messages-search')).not.toBeInTheDocument()
  })

  it('says when nothing matched and when older messages are still being indexed', async () => {
    render(ConversationSearch, { search: async () => ({ hits: [], partial: true }), onjump: () => {}, label: '#general' })
    await page.getByRole('button', { name: 'Search in #general' }).click()
    await page.getByTestId('messages-search-input').fill('x')
    await page.getByTestId('messages-search-input').element().closest('form')!.requestSubmit()
    await expect.element(page.getByTestId('messages-search-empty')).toBeVisible()
    await expect.element(page.getByTestId('messages-search-partial')).toBeVisible()
  })

  it('shows a failed search loudly', async () => {
    render(ConversationSearch, { search: async () => Promise.reject(new Error('gateway down')), onjump: () => {}, label: 'Carl' })
    await page.getByRole('button', { name: 'Search in Carl' }).click()
    await page.getByTestId('messages-search-input').fill('x')
    await page.getByTestId('messages-search-input').element().closest('form')!.requestSubmit()
    await expect.element(page.getByTestId('messages-search-error')).toHaveTextContent('gateway down')
  })
})
