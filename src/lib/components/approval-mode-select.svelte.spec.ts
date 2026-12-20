import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import ApprovalModeSelect from './approval-mode-select.svelte'

// A shadcn Select whose options name themselves (owner 2026-12-20: no "Approvals" text, "Manual
// approval" / "Automatic approval"); "Approvals" stays its accessible name.
describe('approval-mode-select.svelte', () => {
  const trigger = () => page.getByRole('combobox', { name: 'Approvals' })

  it('shows the current mode by its own name and saves a change', async () => {
    const save = vi.fn(async (mode: string) => mode)
    render(ApprovalModeSelect, { mode: 'ask', save })
    await expect.element(trigger()).toHaveTextContent('Manual approval')
    await trigger().click()
    await page.getByRole('option', { name: 'Automatic approval' }).click()
    expect(save).toHaveBeenCalledWith('allow_all')
    await expect.element(trigger()).toHaveTextContent('Automatic approval')
  })

  it('a failed save keeps the previous selection and says so inline', async () => {
    const save = vi.fn(async () => {
      throw new Error('HTTP 403')
    })
    render(ApprovalModeSelect, { mode: 'reasonable', save })
    await expect.element(trigger()).toHaveTextContent('Automatic when reasonable')
    await trigger().click()
    await page.getByRole('option', { name: 'Manual approval' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Could not change the approval mode.')
    await expect.element(trigger()).toHaveTextContent('Automatic when reasonable')
  })

  it('an unloadable mode is shown as unavailable, not as a default', async () => {
    render(ApprovalModeSelect, { mode: null, save: vi.fn() })
    await expect.element(page.getByText('Approval mode could not be loaded.')).toBeInTheDocument()
    expect(page.getByRole('combobox', { name: 'Approvals' }).elements()).toHaveLength(0)
  })
})
