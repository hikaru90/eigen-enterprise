/**
 * How the site capture opens a page (wish f0bc9e1b). `networkidle` never
 * arrives on sites that keep a connection open (analytics beacons, live
 * sockets, streamed shaders) — eigenenterprise.app timed out after 20 s. The
 * capture waits for the `load` event, then a fixed, bounded settle so
 * client-rendered styles land before the computed-style census.
 */

export const NAVIGATION_POLICY = {
  waitUntil: 'load',
  timeoutMs: 30_000,
  settleMs: 1_500,
} as const

/** The slice of a Playwright page the navigation needs (tests pass a fake). */
export type NavigablePage = {
  goto(url: string, options: { waitUntil: 'load'; timeout: number }): Promise<unknown>
  waitForTimeout(ms: number): Promise<void>
}

/** The site did not finish loading: a typed failure the route answers with an agent report. */
export class CaptureNavigationError extends Error {
  readonly code = 'capture_navigation_failed' as const
  readonly url: string

  constructor(url: string, cause: unknown) {
    super(
      `We couldn't open ${url}: the site didn't finish loading within ${NAVIGATION_POLICY.timeoutMs / 1000} seconds. Check that it opens in a browser and try again, or upload your brand guide instead.`,
      { cause },
    )
    this.name = 'CaptureNavigationError'
    this.url = url
  }
}

export async function navigateForCapture(page: NavigablePage, url: string): Promise<void> {
  try {
    await page.goto(url, { waitUntil: NAVIGATION_POLICY.waitUntil, timeout: NAVIGATION_POLICY.timeoutMs })
  } catch (err) {
    throw new CaptureNavigationError(url, err)
  }
  await page.waitForTimeout(NAVIGATION_POLICY.settleMs)
}
