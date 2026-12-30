import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import type { KeptSecret } from '$lib/kernel/secret-tools'
import SecretsPage from './+page.svelte'

vi.mock('$app/forms', () => ({
  enhance: () => ({ destroy: () => undefined }),
  applyAction: async () => {},
  deserialize: (text: string) => JSON.parse(text),
}))

const entry = (over: Partial<KeptSecret>): KeptSecret => ({
  ref: 'secret://password-0123456789ab', kind: 'password', label: null, username: null, location: null, slug: null, description: null,
  createdAt: '2026-12-30T10:00:00Z', lastUsedAt: null, access: 'own', owner: null, sharedWith: [], ...over,
})
const ada = { id: 'u2', name: 'Ada' }
const props = (secrets: KeptSecret[]) => ({ data: { secrets, people: [ada] }, form: null }) as never

describe('Settings → Passwords and keys', () => {
  it('tells two accounts at one service apart, never by a value', async () => {
    render(SecretsPage, props([
      entry({ label: 'Newsletter', location: 'Gmail', slug: 'gmail-onni', username: 'onni@example.com' }),
      entry({ ref: 'secret://github-token-ba9876543210', kind: 'github-token' }),
    ]))
    const rows = page.getByTestId('secret-row')
    await expect.element(rows.nth(0)).toHaveTextContent('gmail-onni')
    await expect.element(rows.nth(0)).toHaveTextContent('onni@example.com · Gmail')
    await expect.element(rows.nth(1)).toHaveTextContent('GitHub token')
  })

  it('one shared with you is to use: no show, edit, share or delete', async () => {
    render(SecretsPage, props([entry({ label: 'Shop', access: 'shared', owner: ada })]))
    await expect.element(page.getByTestId('secret-row')).toHaveTextContent('From Ada')
    await expect.element(page.getByTestId('secret-copy')).toBeVisible()
    for (const id of ['secret-show', 'secret-edit', 'secret-share', 'secret-delete']) expect(page.getByTestId(id).elements()).toHaveLength(0)
  })

  it('adding needs a name and the value; the short name takes its spelling', async () => {
    render(SecretsPage, props([]))
    await expect.element(page.getByTestId('secrets-empty')).toHaveTextContent('Nothing kept yet')
    await page.getByTestId('secret-add').click()
    await expect.element(page.getByLabelText('Password or key', { exact: true })).toHaveAttribute('type', 'password')
    const slug = page.getByLabelText('Short name')
    await slug.fill('Gmail Onni')
    await page.getByLabelText('Description').click()
    await expect.element(slug).toHaveValue('gmail-onni')
  })

  it('sharing saves only once someone is ticked', async () => {
    render(SecretsPage, props([entry({ label: 'Shop' })]))
    await page.getByTestId('secret-share').click()
    await expect.element(page.getByTestId('secret-share-save')).toBeDisabled()
    await page.getByRole('checkbox', { name: 'Ada' }).click()
    await expect.element(page.getByTestId('secret-share-save')).toBeEnabled()
  })

  describe('the value', () => {
    afterEach(() => vi.restoreAllMocks())
    const answer = (body: object) => vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body)))
    const given = { type: 'success', status: 200, data: { ok: true, secret: 'abc123xyz' } }

    it('shows on a click, and is gone from the page once closed', async () => {
      const asked = answer(given)
      render(SecretsPage, props([entry({ label: 'Shop' })]))
      expect(asked).not.toHaveBeenCalled()
      await page.getByTestId('secret-show').click()
      await expect.element(page.getByLabelText('Password', { exact: true })).toHaveValue('abc123xyz')
      await page.getByRole('button', { name: 'Close' }).click()
      await expect.poll(() => document.querySelector('#secret-shown')).toBeNull()
    })

    it('copies without showing it', async () => {
      answer(given)
      const written = vi.spyOn(navigator.clipboard, 'write').mockImplementation(async () => {})
      render(SecretsPage, props([entry({ label: 'Shop' })]))
      await page.getByTestId('secret-copy').click()
      await expect.element(page.getByRole('button', { name: 'Copied: Shop' })).toBeVisible()
      const blob = await written.mock.calls[0]![0]![0]!.getType('text/plain')
      expect(await blob.text()).toBe('abc123xyz')
    })

    it('a refusal is said on the page', async () => {
      answer({ type: 'failure', status: 400, data: { error: 'Not possible' } })
      render(SecretsPage, props([entry({ label: 'Shop' })]))
      await page.getByTestId('secret-show').click()
      await expect.element(page.getByTestId('secrets-row-error')).toHaveTextContent('Not possible')
    })
  })
})
