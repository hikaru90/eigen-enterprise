import type { ComposeDraft } from '../send'
import type { Suggestion } from './recipient-field'
import { createRawSnippet } from 'svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import ComposeForm from './compose-form.svelte'
import InboxPanes from './inbox-panes.svelte'
import { applySuggestion, currentToken } from './recipient-field'

const draft: ComposeDraft = {
  mode: 'new',
  parentId: null,
  fromMailboxId: 'b1',
  fromChoices: [{ id: 'b1', address: 'ana@example.com', name: 'Ana Lind' }],
  to: '',
  cc: '',
  bcc: '',
  subject: '',
  body: '',
  saved: null,
  forwarded: [],
  notForwarded: [],
  blocked: null,
}
const props = {
  submit: () => undefined,
  save: async () => ({ kind: 'failed' as const, error: 'no server in this test', agent: null }),
  discard: async () => null,
  openSaved: () => {},
  close: () => {},
  discardHref: '/m/email/inbox',
}

const people: Suggestion[] = [
  { name: 'Mara Voss', address: 'mara@sender.example', source: 'contact' },
  { name: 'Marc Ode', address: 'marc@home.example', source: 'member' },
]

describe('recipient field (header syntax)', () => {
  it('takes the part after the last comma and replaces it with the chosen person', () => {
    expect(currentToken('ana@x.example, ma')).toBe('ma')
    expect(applySuggestion('ana@x.example, ma', people[0]!)).toBe('ana@x.example, Mara Voss <mara@sender.example>, ')
    expect(applySuggestion('ma', { name: 'Voss, Mara', address: 'm@x.example', source: 'history' })).toBe('"Voss, Mara" <m@x.example>, ')
    expect(applySuggestion('kai', { name: null, address: 'kai@x.example', source: 'history' })).toBe('kai@x.example, ')
  })
})

describe('compose-form.svelte address autocomplete', () => {
  it('suggests as you type in To; arrows move, Enter takes the highlighted one', async () => {
    const suggest = vi.fn(async (q: string) => (q === 'ma' ? people : []))
    render(ComposeForm, { draft, ...props, suggest })
    const to = page.getByLabelText('To', { exact: true })
    await userEvent.type(to, 'ma')
    const list = page.getByRole('listbox', { name: 'Address suggestions' })
    await expect.element(list).toBeVisible()
    expect(suggest).toHaveBeenLastCalledWith('ma')
    await expect.element(page.getByRole('option', { name: /Mara Voss/ })).toHaveAttribute('aria-selected', 'true')
    await expect.element(page.getByRole('option', { name: /Mara Voss/ })).toHaveTextContent('Contact')
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('option', { name: /Marc Ode/ })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    await expect.element(to).toHaveValue('Marc Ode <marc@home.example>, ')
    await expect.element(list).not.toBeInTheDocument()
    // The field still posts as one comma-separated value.
    expect(page.getByTestId('compose').element().querySelector<HTMLInputElement>('input[name="to"]')!.value).toBe(
      'Marc Ode <marc@home.example>, ',
    )
  })

  it('Cc too: Esc closes the list, a click takes a suggestion', async () => {
    render(ComposeForm, { draft, ...props, suggest: async () => people })
    const cc = page.getByLabelText('Cc', { exact: true })
    await userEvent.type(cc, 'm')
    await expect.element(page.getByRole('listbox')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument()
    await userEvent.type(cc, 'a')
    await page.getByRole('option', { name: /Mara Voss/ }).click()
    await expect.element(cc).toHaveValue('Mara Voss <mara@sender.example>, ')
  })
})

describe('inbox-panes.svelte (folder rail + list or mail at full width)', () => {
  const text = (t: string) => createRawSnippet(() => ({ render: () => `<p>${t}</p>` }))
  const snippets = { nav: text('Folders here'), header: text('Header'), list: text('Mail list here'), mail: text('Open mail here') }

  beforeEach(async () => {
    await page.viewport(1400, 900)
  })

  it('shows the folder rail and the list; no fold toggles', async () => {
    render(InboxPanes, { readerOpen: false, ...snippets })
    await expect.element(page.getByText('Folders here')).toBeVisible()
    await expect.element(page.getByText('Mail list here')).toBeVisible()
    await expect.element(page.getByText('Open mail here')).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: /folders|mail list/i })).not.toBeInTheDocument()
  })

  it('an open mail takes the list\'s place; the folder rail stays', async () => {
    render(InboxPanes, { readerOpen: true, ...snippets })
    await expect.element(page.getByText('Open mail here')).toBeVisible()
    await expect.element(page.getByText('Mail list here')).not.toBeInTheDocument()
    await expect.element(page.getByText('Folders here')).toBeVisible()
  })
})
