import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import SecretsPage from './+page.svelte'

const props = (secrets: unknown[]) => ({ data: { secrets }, form: null }) as never

describe('Settings → Passwords and keys', () => {
  it('names what is kept, never by a value', async () => {
    render(SecretsPage, props([
      { ref: 'secret://password-0123456789ab', kind: 'password', label: 'Shop admin login', createdAt: '2026-12-30T10:00:00Z', lastUsedAt: null },
      { ref: 'secret://github-token-ba9876543210', kind: 'github-token', label: null, createdAt: '2026-12-30T10:00:00Z', lastUsedAt: null },
    ]))
    await expect.element(page.getByTestId('secret-row').nth(0)).toHaveTextContent('Shop admin login')
    await expect.element(page.getByTestId('secret-row').nth(1)).toHaveTextContent('GitHub token')
    await expect.element(page.getByRole('button', { name: 'Delete: Shop admin login' })).toBeVisible()
  })

  it('says when nothing is kept; adding asks for a name and the value', async () => {
    render(SecretsPage, props([]))
    await expect.element(page.getByTestId('secrets-empty')).toHaveTextContent('Nothing kept yet')
    await page.getByTestId('secret-add').click()
    await expect.element(page.getByLabelText('Password or key', { exact: true })).toHaveAttribute('type', 'password')
  })
})
