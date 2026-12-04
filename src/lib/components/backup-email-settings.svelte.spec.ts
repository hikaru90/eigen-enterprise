import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import BackupEmailSettings from './backup-email-settings.svelte'

describe('backup-email-settings.svelte (Contribute 979cad5c)', () => {
  it('explains why, and offers to add an address when there is none', async () => {
    render(BackupEmailSettings, { backup: null })
    await expect.element(page.getByTestId('backup-email-why')).toHaveTextContent(/lose access to your main mailbox/)
    await expect.element(page.getByTestId('backup-email-input')).toBeInTheDocument()
    await expect.element(page.getByTestId('backup-email-remove')).not.toBeInTheDocument()
  })

  it('a pending address asks for the mailed code', async () => {
    render(BackupEmailSettings, { backup: { email: 'ada@private.test', verified: false }, error: 'That code is not right.' })
    await expect.element(page.getByTestId('backup-email-pending')).toHaveTextContent('ada@private.test')
    await expect.element(page.getByTestId('backup-email-code')).toBeInTheDocument()
    await expect.element(page.getByTestId('backup-email-input')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('backup-email-error')).toHaveTextContent('That code is not right.')
  })

  it('a confirmed address says so; "Use another address" opens the form', async () => {
    render(BackupEmailSettings, { backup: { email: 'ada@private.test', verified: true } })
    await expect.element(page.getByTestId('backup-email-verified')).toHaveTextContent('ada@private.test is confirmed')
    await expect.element(page.getByTestId('backup-email-input')).not.toBeInTheDocument()
    await page.getByTestId('backup-email-change').click()
    await expect.element(page.getByTestId('backup-email-input')).toBeInTheDocument()
    await expect.element(page.getByTestId('backup-email-remove')).toBeInTheDocument()
  })
})
