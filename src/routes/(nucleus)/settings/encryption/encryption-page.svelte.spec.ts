import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import EncryptionPage from './+page.svelte'

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => undefined }) }))

const CODE = 'EEV1-7K2M-QX4D-9TRB-0WZH-5NCV-E8PJ-3GYA-6SF1'
const props = (over: Record<string, unknown> = {}, form: unknown = null) =>
  ({
    data: {
      encryption: {
        onBox: true, state: 'none', cloud: null, encryptedAt: null, wipedAt: null, managed: false,
        backup: { lastAt: '2026-12-08T10:00:00.000Z', fresh: true }, waiting: null, job: null, ...over,
      },
    },
    form,
  }) as never

describe('Settings → Encryption: what is in the way is said before the first step', () => {
  it('while an update is watched there is no code field and no button, only until when', async () => {
    const until = '2026-12-08T10:48:27.000Z'
    const { container } = render(EncryptionPage, props({ waiting: { for: 'update', until, message: 'x' } }))
    const time = new Date('2026-12-08T10:49:00.000Z').toLocaleTimeString(undefined, { timeStyle: 'short' })
    await expect.element(page.getByTestId('encryption-waiting')).toHaveTextContent(time)
    expect(container.querySelectorAll('form, input, button')).toHaveLength(0)
  })

  it('without a fresh backup it asks for one first', async () => {
    const { container } = render(EncryptionPage, props({ state: 'connected', backup: { lastAt: null, fresh: false } }))
    await expect.element(page.getByTestId('encryption-backup')).toBeVisible()
    expect(container.querySelectorAll('form')).toHaveLength(0)
  })

  it('the steps come back by themselves, and a code already shown stays', async () => {
    const connected = { state: 'connected', cloud: 'https://cloud.example.com' }
    const { rerender } = render(EncryptionPage, props(connected, { action: 'recovery', ok: true, recoveryCode: CODE }))
    await expect.element(page.getByTestId('encryption-recovery-code')).toHaveTextContent(CODE)
    await rerender(props({ ...connected, waiting: { for: 'backup', until: null, message: 'x' } }))
    await expect.element(page.getByTestId('encryption-waiting')).toBeVisible()
    await rerender(props(connected))
    await expect.element(page.getByTestId('encryption-recovery-code')).toHaveTextContent(CODE)
  })
})
