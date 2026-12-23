import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'

vi.mock('$app/paths', () => ({ base: '', resolve: (path: string) => path }))
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => undefined }) }))

import ModuleOffPage from './module-off-page.svelte'

/**
 * A switched-off module opens inside the shell (owner, 2026-12-20): the title slot with the
 * grey mark and "Not active", one card saying it is off, what it does and that nothing is lost;
 * owner/admins switch it on here (Settings › Modules' own ?/activate action, the registry's
 * kernel.module_activate) or open Settings › Modules at its row; members are told an admin can.
 */
describe('module-off-page.svelte', () => {
  it('for the owner/admin: the title slot, the card, Switch on (the registry action) and the way to its row in Settings', async () => {
    render(ModuleOffPage, { off: { id: 'calls', name: 'Calls', canManage: true } })
    await expect.element(page.getByRole('heading', { level: 1, name: 'Calls' })).toBeVisible()
    await expect.element(page.getByTestId('module-status')).toHaveTextContent('Not active')
    await expect.element(page.getByTestId('page-mark')).toHaveClass(/mark-grey/)
    await expect.element(page.getByRole('heading', { level: 2 })).toHaveTextContent('Calls is switched off')
    await expect.element(page.getByText("Nothing is lost while it's off.", { exact: false })).toBeInTheDocument()
    const switchOn = page.getByTestId('plugin-off-switch-on')
    await expect.element(switchOn).toHaveTextContent('Switch on Calls')
    const form = switchOn.element().closest('form')!
    expect(form.getAttribute('action')).toBe('/settings/modules?/activate')
    expect(new FormData(form).get('module_id')).toBe('calls')
    await expect.element(page.getByTestId('plugin-off-switch')).toHaveAttribute('href', '/settings/modules#plugin-calls')
    await expect.element(page.getByTestId('plugin-off-ask')).not.toBeInTheDocument()
    // No bare error page: no status code, no way "back to the dashboard".
    await expect.element(page.getByText('Error 404')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('error-back')).not.toBeInTheDocument()
  })

  it('for a member: says an admin can switch it on, no switch', async () => {
    render(ModuleOffPage, { off: { id: 'drive', name: 'Drive', canManage: false } })
    await expect.element(page.getByRole('heading', { level: 2 })).toHaveTextContent('Drive is switched off')
    await expect.element(page.getByTestId('plugin-off-ask')).toHaveTextContent('An admin can switch Drive on.')
    await expect.element(page.getByTestId('plugin-off-switch-on')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('plugin-off-switch')).not.toBeInTheDocument()
  })
})
