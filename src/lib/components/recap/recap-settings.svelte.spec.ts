import type { RecapSettings, RecapSettingsState } from './recap-api'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import RecapSettingsCard from './recap-settings.svelte'

const base: RecapSettings = {
  enabled: true,
  sendsFrom: '08:00',
  timeZone: 'Europe/Berlin',
  timeZoneFrom: 'you',
  companyTimeZone: null,
  canSetCompanyTimeZone: false,
  last: null,
}
const ok = (over: Partial<RecapSettings> = {}): RecapSettingsState => ({ kind: 'settings', settings: { ...base, ...over } })

describe('recap-settings.svelte — Settings → Account → Daily recap', () => {
  it('on by default: the switch is on and says which time zone it is sent in', async () => {
    render(RecapSettingsCard, { load: async () => ok(), save: vi.fn() })
    await expect.element(page.getByRole('switch', { name: 'Daily recap' })).toBeChecked()
    await expect.element(page.getByTestId('recap-zone')).toHaveTextContent('Sent in your time zone, Europe/Berlin.')
    await expect.element(page.getByTestId('recap-company-zone')).not.toBeInTheDocument()
  })

  it('switching it off saves enabled: false through recap.settings_set', async () => {
    const save = vi.fn(async () => ok({ enabled: false }))
    render(RecapSettingsCard, { load: async () => ok(), save })
    await page.getByRole('switch', { name: 'Daily recap' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('The daily recap is off.')
    expect(save).toHaveBeenCalledWith({ enabled: false })
    await expect.element(page.getByRole('switch', { name: 'Daily recap' })).not.toBeChecked()
  })

  it('no time zone anywhere: it says no recap is sent, and an admin can set the company’s from this device', async () => {
    const save = vi.fn(async () => ok({ timeZone: 'Europe/Berlin', timeZoneFrom: 'company', companyTimeZone: 'Europe/Berlin', canSetCompanyTimeZone: true }))
    render(RecapSettingsCard, {
      load: async () => ok({ timeZone: null, timeZoneFrom: null, canSetCompanyTimeZone: true }),
      save,
      deviceTimeZone: 'Europe/Berlin',
    })
    await expect.element(page.getByTestId('recap-zone')).toHaveTextContent('No recap yet: there is no time zone to send it in.')
    await page.getByTestId('recap-company-zone-use-device').click()
    expect(save).toHaveBeenCalledWith({ companyTimeZone: 'Europe/Berlin' })
    await expect.element(page.getByTestId('recap-zone')).toHaveTextContent('Sent in the company’s time zone, Europe/Berlin')
  })

  it('shows the latest recap’s state, a failure with its error', async () => {
    render(RecapSettingsCard, { load: async () => ok({ last: { day: '2026-12-03', status: 'failed', error: 'gateway down' } }), save: vi.fn() })
    await expect.element(page.getByTestId('recap-last')).toHaveTextContent('The recap of 2026-12-03 could not be made: gateway down')
  })

  it('switched off for the company: says so, no switch', async () => {
    render(RecapSettingsCard, { load: async () => ({ kind: 'off' }), save: vi.fn() })
    await expect.element(page.getByTestId('recap-module-off')).toHaveTextContent('switched off for the company')
    await expect.element(page.getByRole('switch')).not.toBeInTheDocument()
  })
})
