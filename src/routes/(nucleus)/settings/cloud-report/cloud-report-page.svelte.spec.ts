import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import CloudReportPage from './+page.svelte'

const REPORT = {
  protocol: 1,
  eeVersion: '0.6.25',
  features: ['activity'],
  release: null,
  health: { os: 'healthy', reconcileError: null },
  seats: 4,
  hosts: ['os.acme.example.com'],
  disk: null,
  backup: null,
  ignoredFields: [],
}
const props = (cloudReport: Record<string, unknown>) => ({ data: { cloudReport } }) as never

describe('Settings → What eigenEnterprise Cloud sees', () => {
  it('a self-hosted server says nothing is sent', async () => {
    render(CloudReportPage, props({ state: 'not_hosted', controlPlane: null, sentAt: null, report: null }))
    await expect.element(page.getByTestId('cloud-report-not-hosted')).toHaveTextContent('Nothing is sent')
  })

  it('hosted, before the first report: says so, naming the hosting', async () => {
    render(CloudReportPage, props({ state: 'not_sent_yet', controlPlane: 'https://cloud.example.com', sentAt: null, report: null }))
    await expect.element(page.getByTestId('cloud-report-not-sent')).toHaveTextContent('cloud.example.com')
  })

  it('every field of the last report with its value, the nothing-else sentence, and the raw report on request', async () => {
    render(CloudReportPage, props({ state: 'sent', controlPlane: 'https://cloud.example.com', sentAt: '2026-12-28T10:00:00.000Z', report: REPORT }))
    await expect.element(page.getByTestId('cloud-report-sent-at')).toHaveTextContent('cloud.example.com')
    const fields = page.getByTestId('cloud-report-field').elements()
    expect(fields.map((f) => f.getAttribute('data-field'))).toEqual(Object.keys(REPORT))
    await expect.element(page.getByText('People with an account')).toBeVisible()
    await expect.element(page.getByTestId('cloud-report-nothing-else')).toHaveTextContent('no names or email addresses')
    expect(page.getByTestId('cloud-report-raw').elements()).toHaveLength(0)
    await page.getByTestId('cloud-report-raw-toggle').click()
    await expect.element(page.getByTestId('cloud-report-raw')).toHaveTextContent('"seats": 4')
  })
})
