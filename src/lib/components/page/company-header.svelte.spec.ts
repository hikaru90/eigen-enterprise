import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import CompanyHeader from './company-header.svelte'

const caps = (granted: readonly string[]) =>
  Object.fromEntries(CAPABILITIES.map((c) => [c, granted.includes(c)])) as Capabilities

describe('company-header: the Company area header (d432ec2c, 8a2ddc1d)', () => {
  it('titles the page Company and lists AI Co-workers and Brand among its tabs, the current one marked', async () => {
    render(CompanyHeader, { props: { capabilities: caps(CAPABILITIES), current: 'coworkers' } })
    await expect.element(page.getByRole('heading', { level: 1, name: 'Company' })).toBeVisible()
    await expect
      .element(page.getByTestId('company-nav-coworkers'))
      .toHaveTextContent('AI Co-workers')
    await expect
      .element(page.getByTestId('company-nav-coworkers'))
      .toHaveAttribute('href', '/coworkers')
    await expect
      .element(page.getByTestId('company-nav-coworkers'))
      .toHaveAttribute('aria-current', 'page')
    await expect.element(page.getByTestId('company-nav-brand')).toHaveAttribute('href', '/brand')
    await expect.element(page.getByTestId('company-nav-brand')).not.toHaveAttribute('aria-current')
    await expect.element(page.getByTestId('company-nav-members')).toBeVisible()
  })

  it('offers a member only the sections they may open', async () => {
    render(CompanyHeader, { props: { capabilities: caps([]), current: 'brand' } })
    await expect
      .element(page.getByTestId('company-nav-brand'))
      .toHaveAttribute('aria-current', 'page')
    await expect.element(page.getByTestId('company-nav-members')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('company-nav-company')).not.toBeInTheDocument()
  })

  it('has the company brain as a tab, "Company brain", leading to what the brain knows (owner, 2026-12-04)', async () => {
    render(CompanyHeader, { props: { capabilities: caps([]), current: 'brain' } })
    await expect.element(page.getByTestId('company-nav-brain')).toHaveTextContent('Company brain')
    await expect
      .element(page.getByTestId('company-nav-brain'))
      .toHaveAttribute('href', '/m/memory/capture')
    await expect
      .element(page.getByTestId('company-nav-brain'))
      .toHaveAttribute('aria-current', 'page')
  })
})
