import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import PreparedReply from './prepared-reply.svelte'

describe('prepared-reply.svelte', () => {
  it('shows the AI’s draft, marked as such; it opens or is discarded, and nothing here sends it', async () => {
    render(PreparedReply, { reply: { draftId: 'd1', version: 2, text: 'Hi Mara,\nyes.' }, href: '/open', submit: () => undefined })
    const card = page.getByTestId('prepared-reply')
    await expect.element(card).toHaveTextContent('Reply is ready')
    await expect.element(card).toHaveTextContent('Prepared by the AI')
    await expect.element(page.getByRole('link', { name: 'Open reply' })).toHaveAttribute('href', '/open')
    const forms = [...card.element().querySelectorAll('form')]
    expect(forms.map((f) => f.getAttribute('action'))).toEqual(['?/deleteDraft'])
    expect(new FormData(forms[0]!).get('draftVersion')).toBe('2')
  })
})
