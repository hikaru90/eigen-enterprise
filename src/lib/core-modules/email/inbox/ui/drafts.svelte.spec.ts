import type { ComposeDraft, SavedDraft } from '../send'
import type { DraftListItem } from '../view'
import type { DraftSaveResult } from './draft-saver'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import ComposeForm from './compose-form.svelte'
import DraftList from './draft-list.svelte'

const saved = (over: Partial<SavedDraft> = {}): SavedDraft => ({ id: 'd1', version: 1, origin: 'person', attachments: [], gone: false, ...over })
const draft = (over: Partial<ComposeDraft> = {}): ComposeDraft => ({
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
  ...over,
})

function setup(over: Partial<ComposeDraft> = {}) {
  let version = over.saved?.version ?? 0
  const save = vi.fn(async (_form: FormData): Promise<DraftSaveResult<SavedDraft>> => ({ kind: 'saved', draft: saved({ version: ++version }) }))
  const discard = vi.fn(async () => null)
  const close = vi.fn()
  const openSaved = vi.fn()
  const view = render(ComposeForm, { draft: draft(over), submit: () => undefined, save, discard, close, openSaved, discardHref: '/m/email/inbox', suggest: async () => [] })
  return { save, discard, close, openSaved, view }
}

describe('compose-form.svelte drafts', () => {
  it('saves by itself after a pause, then goes on from the saved version', async () => {
    const { save } = setup()
    await userEvent.type(page.getByLabelText('Subject', { exact: true }), 'Offer')
    await expect.element(page.getByTestId('draft-saved')).toBeVisible()
    expect(save.mock.calls[0]![0].get('subject')).toBe('Offer')
    expect(save.mock.calls[0]![0].get('draftId')).toBe('')
    await userEvent.type(page.getByLabelText('Message', { exact: true }), 'Hi')
    await page.getByRole('button', { name: 'Save draft' }).click()
    // Each save goes on from the version the one before returned (the fake bumps it per save). A slow run may
    // autosave once more while "Hi" is typed, so count the saves instead of assuming exactly two.
    await vi.waitFor(() => expect(save.mock.calls.at(-1)![0].get('body')).toBe('Hi'))
    const last = save.mock.calls.at(-1)![0]
    expect(last.get('draftVersion')).toBe(String(save.mock.calls.length - 1))
    expect(last.get('draftId')).toBe('d1')
  })

  it('opens a saved draft with Bcc and files; a file can be taken off', async () => {
    const { save } = setup({ bcc: 'b@x.co', saved: saved({ attachments: [{ id: 'a1', filename: 'note.txt', sizeBytes: 5 }] }) })
    await expect.element(page.getByTestId('compose-bcc-chip')).toHaveTextContent('b@x.co')
    await page.getByRole('button', { name: 'Remove note.txt' }).click()
    await vi.waitFor(() => expect(save).toHaveBeenCalled(), 5000)
    expect(save.mock.calls[0]![0].getAll('removeAttachment')).toEqual(['a1'])
  })

  it('changed elsewhere: says so, sends nothing over it, keeps mine as its own draft', async () => {
    const { save, openSaved } = setup({ saved: saved(), body: 'old' })
    save.mockResolvedValueOnce({ kind: 'conflict' })
    await page.getByLabelText('Message', { exact: true }).fill('mine')
    await page.getByRole('button', { name: 'Save draft' }).click()
    await expect.element(page.getByTestId('draft-conflict')).toHaveTextContent('nothing was overwritten')
    await expect.element(page.getByRole('button', { name: 'Send' })).toBeDisabled()
    await page.getByRole('button', { name: 'Keep mine as a new draft' }).click()
    await expect.element(page.getByTestId('draft-conflict')).not.toBeInTheDocument()
    const last = save.mock.calls.at(-1)![0]
    expect([last.get('draftId'), last.get('body'), last.get('copyFrom')]).toEqual(['', 'mine', 'd1'])
    expect(openSaved).not.toHaveBeenCalled()
  })

  it('closing keeps the draft (saved first), Discard deletes it', async () => {
    const one = setup({ saved: saved() })
    await page.getByLabelText('Message', { exact: true }).fill('keep me')
    await page.getByRole('link', { name: 'Close' }).click()
    await vi.waitFor(() => expect(one.close).toHaveBeenCalled())
    expect(one.save).toHaveBeenCalledTimes(1)
    expect(one.discard).not.toHaveBeenCalled()
    one.view.unmount()
    const two = setup({ saved: saved() })
    await page.getByTestId('compose-discard').click()
    await vi.waitFor(() => expect(two.close).toHaveBeenCalled())
    expect(two.discard).toHaveBeenCalledWith(saved())
  })

  it('a draft that is gone says so; leaving by another link still keeps unsaved text', async () => {
    const { save, view } = setup()
    await page.getByLabelText('Message', { exact: true }).fill('typed')
    view.unmount()
    expect(save).toHaveBeenCalledTimes(1)
    setup({ saved: saved({ version: 0, gone: true }) })
    await expect.element(page.getByTestId('draft-conflict')).toHaveTextContent('no longer there')
  })

  it('a reply prepared by the AI says that only Send sends it', async () => {
    setup({ saved: saved({ origin: 'ai' }) })
    await expect.element(page.getByTestId('draft-by-ai')).toHaveTextContent('only sent when you press Send')
  })
})

describe('draft-list.svelte', () => {
  const d: DraftListItem = { id: 'd1', version: 3, mode: 'new', parentId: null, to: '', subject: 'Offer', snippet: 'Hi', updatedAt: '2026-12-07T08:00:00.000Z', hasAttachments: true, origin: 'ai' }
  it('lists drafts with a link, the AI mark and a delete that names its version', async () => {
    render(DraftList, { drafts: [d], selectedId: null, href: () => '/open', submit: () => undefined })
    await expect.element(page.getByTestId('draft-d1')).toHaveAttribute('href', '/open')
    await expect.element(page.getByTestId('draft-d1')).toHaveTextContent('(no recipient yet)')
    await expect.element(page.getByTestId('draft-ai-badge')).toHaveTextContent('Prepared by the AI')
    const form = page.getByTestId('drafts-list').element().querySelector('form')!
    expect(new FormData(form).get('draftVersion')).toBe('3')
  })
})
