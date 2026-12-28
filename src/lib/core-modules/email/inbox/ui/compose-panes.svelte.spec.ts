import type { ComposeDraft } from '../send'
import type { Suggestion } from './recipient-field'
import { createRawSnippet } from 'svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import ComposeForm from './compose-form.svelte'
import InboxPanes from './inbox-panes.svelte'
import { formatPerson, isValidEntry, joinRecipients, splitRecipients } from './recipient-field'

const draft: ComposeDraft = {
  mode: 'new',
  parentId: null,
  fromMailboxId: 'b1',
  fromChoices: [{ id: 'b1', address: 'ana@example.com', name: 'Ana Lind', signature: null }],
  to: '',
  cc: '',
  bcc: '',
  subject: '',
  body: '',
  quoted: '',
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
  saveSignature: async () => null,
}

const people: Suggestion[] = [
  { name: 'Mara Voss', address: 'mara@sender.example', source: 'contact' },
  { name: 'Marc Ode', address: 'marc@home.example', source: 'member' },
]

describe('recipient field (header syntax)', () => {
  it('splits on , and ; outside quotes and <…>, formats people, checks address syntax', () => {
    expect(splitRecipients('a@x.example; "Voss, Mara" <m@x.example>, ,b@y.example')).toEqual([
      'a@x.example',
      '"Voss, Mara" <m@x.example>',
      'b@y.example',
    ])
    expect(formatPerson({ name: 'Voss, Mara', address: 'm@x.example' })).toBe('"Voss, Mara" <m@x.example>')
    expect(formatPerson({ name: null, address: 'kai@x.example' })).toBe('kai@x.example')
    expect(isValidEntry('Mara <m@x.example>')).toBe(true)
    expect(isValidEntry('mara@x')).toBe(false)
    expect(joinRecipients(['a@x.example'], ' b@')).toBe('a@x.example, b@')
  })
})

const posted = (field: string) =>
  page.getByTestId('compose').element().querySelector<HTMLInputElement>(`input[name="${field}"]`)!.value

describe('compose-form.svelte recipient chips', () => {
  it('suggests as you type in To; arrows move, Enter makes the highlighted one a chip', async () => {
    const suggest = vi.fn(async (q: string) => (q === 'ma' ? people : []))
    render(ComposeForm, { draft, ...props, suggest, company: async () => [] })
    const to = page.getByLabelText('To', { exact: true })
    await expect.element(to).toHaveAttribute('placeholder', 'Enter a name or address')
    await userEvent.type(to, 'ma')
    const list = page.getByRole('listbox', { name: 'Address suggestions' })
    await expect.element(page.getByRole('option', { name: /Mara Voss/ })).toBeVisible()
    expect(suggest).toHaveBeenLastCalledWith('ma')
    await expect.element(page.getByRole('option', { name: /Mara Voss/ })).toHaveAttribute('aria-selected', 'true')
    await expect.element(page.getByRole('option', { name: /Mara Voss/ })).toHaveTextContent('Contact')
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('option', { name: /Marc Ode/ })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByTestId('compose-to-chip')).toHaveTextContent('Marc Ode')
    await expect.element(to).toHaveValue('')
    await expect.element(list).not.toBeInTheDocument()
    // The field still posts as one comma-separated value.
    expect(posted('to')).toBe('Marc Ode <marc@home.example>')
  })

  it('comma, space and a pasted list make chips; a bad address is a red chip; × removes one', async () => {
    render(ComposeForm, { draft, ...props, suggest: async () => [], company: async () => [] })
    const to = page.getByLabelText('To', { exact: true })
    await userEvent.type(to, 'one@x.example,')
    await userEvent.type(to, 'two@x.example ')
    await userEvent.type(to, 'nope{Enter}')
    const chips = page.getByTestId('compose-to-chip')
    await expect.element(chips.nth(2)).toHaveTextContent('nope')
    expect(chips.nth(2).element().getAttribute('data-invalid')).toBe('true')
    expect(chips.nth(0).element().getAttribute('data-invalid')).toBeNull()
    expect(posted('to')).toBe('one@x.example, two@x.example, nope')
    await page.getByRole('button', { name: 'Remove nope' }).click()
    expect(posted('to')).toBe('one@x.example, two@x.example')
    await userEvent.fill(to, 'a@y.example; B <b@y.example>, ')
    await expect.element(chips.nth(3)).toHaveTextContent('B')
    expect(posted('to')).toBe('one@x.example, two@x.example, a@y.example, B <b@y.example>')
  })

  it('"Whole company" expands into one chip per person', async () => {
    const company = vi.fn(async () => [
      { name: 'Ana Lind', address: 'ana@home.example' },
      { name: null, address: 'ben@home.example' },
    ])
    render(ComposeForm, { draft, ...props, suggest: async () => people, company })
    const cc = page.getByLabelText('Cc', { exact: true })
    await userEvent.type(cc, 'm')
    await expect.element(page.getByRole('listbox')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument()
    await userEvent.type(cc, 'a')
    await page.getByRole('option', { name: /Whole company/ }).click()
    await expect.element(page.getByTestId('compose-cc-chip').nth(1)).toHaveTextContent('ben@home.example')
    expect(posted('cc')).toBe('Ana Lind <ana@home.example>, ben@home.example')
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
