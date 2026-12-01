import { describe, expect, it, vi } from 'vitest'
import { CaptureNavigationError, NAVIGATION_POLICY, navigateForCapture } from './navigation'

describe('navigateForCapture', () => {
  it('waits for load (never networkidle) with the bounded timeout, then a fixed settle', async () => {
    const page = { goto: vi.fn(async () => null), waitForTimeout: vi.fn(async () => {}) }
    await navigateForCapture(page, 'https://eigenenterprise.app/')
    expect(page.goto).toHaveBeenCalledWith('https://eigenenterprise.app/', {
      waitUntil: 'load',
      timeout: NAVIGATION_POLICY.timeoutMs,
    })
    expect(page.waitForTimeout).toHaveBeenCalledWith(NAVIGATION_POLICY.settleMs)
    expect(NAVIGATION_POLICY.settleMs).toBeLessThanOrEqual(3_000)
  })

  it('wraps a failed navigation in CaptureNavigationError, keeping the cause', async () => {
    const cause = new Error('page.goto: Timeout 30000ms exceeded.')
    const page = {
      goto: vi.fn(async () => {
        throw cause
      }),
      waitForTimeout: vi.fn(async () => {}),
    }
    const err = await navigateForCapture(page, 'https://x.example/').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CaptureNavigationError)
    expect((err as CaptureNavigationError).code).toBe('capture_navigation_failed')
    expect((err as CaptureNavigationError).url).toBe('https://x.example/')
    expect((err as Error).cause).toBe(cause)
    expect(page.waitForTimeout).not.toHaveBeenCalled()
  })
})
