import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import MailNotes from './mail-notes.svelte'

describe('mail-notes.svelte', () => {
  it('lists the to-dos, each with one click to make it a task, taken ones marked', async () => {
    render(MailNotes, {
      submit: () => undefined,
      notes: { summary: null, todos: [{ id: 't1', text: 'Call Mara', taken: null }, { id: 't2', text: 'Pay', taken: 'me' }, { id: 't3', text: 'Sign', taken: 'other' }] },
    })
    const button = page.getByRole('button', { name: 'Make “Call Mara” my task' })
    await expect.element(button).toBeVisible()
    expect(new FormData(button.element().closest('form')!).get('todoId')).toBe('t1')
    await expect.element(page.getByText('In your tasks')).toBeVisible()
    await expect.element(page.getByText('A colleague took it')).toBeVisible()
  })

  it('shows the summary when there is nothing to do', async () => {
    render(MailNotes, { submit: () => undefined, notes: { summary: 'Mara says thanks.', todos: [] } })
    await expect.element(page.getByTestId('mail-notes')).toHaveTextContent('Summary · by the AI')
    await expect.element(page.getByText('Mara says thanks.')).toBeVisible()
    // Marked as the company brain's work: the yellow brain note with the brain icon.
    const note = page.getByTestId('mail-notes').element()
    expect(note.classList.contains('brain-note')).toBe(true)
    expect(note.querySelector('.mark-yellow .lucide-brain')).not.toBeNull()
  })
})
