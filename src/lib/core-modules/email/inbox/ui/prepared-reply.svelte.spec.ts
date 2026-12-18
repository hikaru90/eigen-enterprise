import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import PreparedReply from './prepared-reply.svelte'

describe('prepared-reply.svelte', () => {
  it('shows the AI’s draft, marked as such; it opens or is discarded, and nothing here sends it', async () => {
    render(PreparedReply, { reply: { draftId: 'd1', version: 2, text: 'Hi Mara,\nyes.', suggested: false }, href: '/open', submit: () => undefined })
    const card = page.getByTestId('prepared-reply')
    await expect.element(card).toHaveTextContent('Reply is ready')
    await expect.element(card).toHaveTextContent('Prepared by the AI')
    await expect.element(page.getByRole('link', { name: 'Open reply' })).toHaveAttribute('href', '/open')
    const forms = [...card.element().querySelectorAll('form')]
    expect(forms.map((f) => f.getAttribute('action'))).toEqual(['?/deleteDraft'])
    expect(new FormData(forms[0]!).get('draftVersion')).toBe('2')
  })

  it('a suggestion (not in Drafts yet): Use reply makes it a draft and opens it, Dismiss lets it go', async () => {
    render(PreparedReply, { reply: { draftId: 'd1', version: 1, text: 'Hi Mara,\nyes.', suggested: true }, href: '/open', submit: () => undefined })
    const card = page.getByTestId('prepared-reply')
    await expect.element(card).toHaveTextContent('Suggested reply')
    await expect.element(card).toHaveTextContent('Not in Drafts until you use it')
    await expect.element(page.getByRole('button', { name: 'Use reply' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Dismiss' })).toBeVisible()
    const forms = [...card.element().querySelectorAll('form')]
    expect(forms.map((f) => f.getAttribute('action'))).toEqual(['?/useSuggestion', '?/dismissSuggestion'])
    expect(new FormData(forms[0]!).get('open')).toBe('/open')
    expect(new FormData(forms[1]!).get('draftVersion')).toBe('1')
  })
})
