import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import type { PlanUsage } from '$lib/plan/plan'
import PlanCard from './plan-card.svelte'

/** Wish cb1be164: on Free the owner sees how to get Professional. */
const free: PlanUsage = {
  limited: true,
  people: { used: 1, invited: 0, max: 2 },
  storageBytes: { used: 0, max: 10 * 1024 ** 3 },
  memories: { used: 0, max: 1000 },
  coworkers: false,
  backups: false,
  nextPerson: { seatCents: 1900, needsUpgrade: false },
}
const professional: PlanUsage = { ...free, people: { used: 3, invited: 0, max: null } }

describe('plan-card.svelte upgrade', () => {
  it('offers the owner on Free an upgrade that opens the invite', async () => {
    const onupgrade = vi.fn()
    render(PlanCard, { plan: free, isOwner: true, onupgrade })
    await expect.element(page.getByTestId('plan-upgrade-offer')).toHaveTextContent(/3rd person/)
    await page.getByTestId('plan-upgrade-open').click()
    expect(onupgrade).toHaveBeenCalledOnce()
  })

  it('shows no upgrade to admins, on Professional, or without a plan', async () => {
    const a = render(PlanCard, { plan: free, isOwner: false, onupgrade: vi.fn() })
    await expect.element(page.getByTestId('plan-card')).toBeVisible()
    expect(page.getByTestId('plan-upgrade-offer').elements()).toHaveLength(0)
    a.unmount()
    const b = render(PlanCard, { plan: professional, isOwner: true, onupgrade: vi.fn() })
    await expect.element(page.getByTestId('plan-card')).toBeVisible()
    expect(page.getByTestId('plan-upgrade-offer').elements()).toHaveLength(0)
    b.unmount()
    render(PlanCard, { plan: { ...free, limited: false, people: { used: 1, invited: 0, max: null }, nextPerson: null }, isOwner: true, onupgrade: vi.fn() })
    await expect.element(page.getByTestId('plan-card')).toBeVisible()
    expect(page.getByTestId('plan-upgrade-offer').elements()).toHaveLength(0)
  })
})
