import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import AppUsageCard, { formatBytes } from './app-usage-card.svelte'

/** Wish 2e591a0e: an app's memory and traffic, "not available" with the reason, never a fake zero. */

describe('app-usage-card', () => {
  it('shows memory and traffic, and an unreadable figure as not available with its reason', async () => {
    render(AppUsageCard, {
      props: {
        usageError: null,
        usage: {
          workload: 'shop',
          unit: 'ee-shop-a.service',
          state: 'active',
          since: 'Mon 2026-12-01 09:00:00 UTC',
          memory: {
            current: { available: true, bytes: 52428800 },
            peak: { available: false, reason: 'needs systemd 255+' },
          },
          network: {
            ingress: { available: true, bytes: 1536 },
            egress: { available: true, bytes: 0 },
          },
          readAt: '2026-12-01T10:00:00.000Z',
        },
      },
    })
    await expect.element(page.getByText('50.0 MB')).toBeVisible()
    await expect.element(page.getByText('1.5 KB')).toBeVisible()
    await expect.element(page.getByText('0 B')).toBeVisible()
    await expect.element(page.getByText('needs systemd 255+')).toBeVisible()
    await expect.element(page.getByText(/since the live version started/)).toBeVisible()
  })

  it('formats bytes', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1024 * 1024 * 1024 * 3)).toBe('3.0 GB')
  })
})
