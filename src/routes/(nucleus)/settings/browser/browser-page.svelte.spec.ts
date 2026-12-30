import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import BrowserSettingsPage from './+page.svelte'

const props = (browsers: unknown) => ({ data: { browsers }, form: null }) as never

describe("Settings → Co-workers' browser", () => {
  it('lists each co-worker’s signed-in sites, each with its sign-out', async () => {
    render(BrowserSettingsPage, props([
      { coworker_id: 'cw1', name: 'Ada', running: true, controlled_by: null, sites: [{ host: 'portal.example', signed_in_at: '2026-12-30T10:00:00Z', signed_in_by: 'boss' }], sign_in_request: null },
    ]))
    await expect.element(page.getByTestId('browser-site')).toHaveTextContent('portal.example')
    await expect.element(page.getByRole('button', { name: 'Sign out of portal.example' })).toBeVisible()
    await expect.element(page.getByTestId('browser-sign-out-all')).toBeVisible()
  })

  it.each([
    [[], 'No sign-ins'],
    [null, 'not available on this server'],
  ])('without any (%j) it says %s', async (browsers, words) => {
    render(BrowserSettingsPage, props(browsers))
    await expect.element(page.getByTestId('browser-settings-empty')).toHaveTextContent(words)
  })
})
