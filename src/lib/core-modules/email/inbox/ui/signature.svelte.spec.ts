import type { ComposeDraft } from '../send'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import ComposeForm from './compose-form.svelte'
import SignatureDialog from './signature-dialog.svelte'

/** The saved mail signature (wish 333c71dd): its dialog, and how the compose form carries it. */
const props = (over: object = {}) => ({
  mailboxId: 'b1',
  address: 'ana@example.com',
  load: async () => null as string | null,
  generate: async () => 'Ana Lind\nAcme',
  save: vi.fn(async (_id: string, _text: string) => null),
  onclose: vi.fn(),
  ...over,
})

describe('signature-dialog.svelte', () => {
  it('starts from the profile when nothing is saved, shows how a mail ends, saves the edited text', async () => {
    const p = props()
    render(SignatureDialog, p)
    const text = page.getByLabelText('Your signature')
    await expect.element(text).toHaveValue('Ana Lind\nAcme')
    await text.fill('Ana\nAcme GmbH')
    await expect.element(page.getByTestId('signature-preview')).toHaveTextContent('-- Ana Acme GmbH')
    await page.getByRole('button', { name: 'Save signature' }).click()
    await vi.waitFor(() => expect(p.onclose).toHaveBeenCalled())
    expect(p.save).toHaveBeenCalledWith('b1', 'Ana\nAcme GmbH')
  })

  it('opens what is saved; an emptied one can be removed; a refusal stays on screen', async () => {
    const p = props({ load: async () => 'Saved one', save: vi.fn(async () => ({ error: 'Not today.', agent: null })) })
    render(SignatureDialog, p)
    const text = page.getByLabelText('Your signature')
    await expect.element(text).toHaveValue('Saved one')
    await text.fill('')
    await page.getByRole('button', { name: 'Remove signature' }).click()
    await expect.element(page.getByTestId('signature-error')).toHaveTextContent('Not today.')
    expect(p.onclose).not.toHaveBeenCalled()
  })
})

describe('compose-form.svelte signature', () => {
  const draft: ComposeDraft = {
    mode: 'new',
    parentId: null,
    fromMailboxId: 'b1',
    fromChoices: [
      { id: 'b1', address: 'ana@example.com', name: 'Ana Lind', signature: 'Ana' },
      { id: 'b2', address: 'sales@example.com', name: null, signature: 'Sales team' },
    ],
    to: '',
    cc: '',
    bcc: '',
    subject: '',
    body: 'Hi\n\n-- \nAna',
    quoted: '',
    saved: null,
    forwarded: [],
    notForwarded: [],
    blocked: null,
  }
  const form = {
    draft,
    submit: () => undefined,
    save: async () => ({ kind: 'failed' as const, error: 'no server in this test', agent: null }),
    discard: async () => null,
    openSaved: () => {},
    close: () => {},
    discardHref: '/m/email/inbox',
    saveSignature: async () => null,
  }

  it('follows the From mailbox', async () => {
    render(ComposeForm, form)
    await page.getByLabelText('From').selectOptions('b2')
    await expect.element(page.getByTestId('compose-body')).toHaveValue('Hi\n\n-- \nSales team')
  })

  it('takes a changed one into the open mail, saved or for this mail only', async () => {
    const fetched = vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json({ text: 'Ana' }))
    render(ComposeForm, form)
    await page.getByTestId('compose-signature').click()
    const text = page.getByLabelText('Your signature')
    await expect.element(text).toHaveValue('Ana')
    await text.fill('Ana Lind')
    await page.getByRole('button', { name: 'Only in this mail' }).click()
    await expect.element(page.getByTestId('compose-body')).toHaveValue('Hi\n\n-- \nAna Lind')
    fetched.mockRestore()
  })
})
