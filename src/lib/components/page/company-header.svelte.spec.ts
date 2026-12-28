import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import CompanyHeader from './company-header.svelte'

const caps = (granted: readonly string[]) =>
  Object.fromEntries(CAPABILITIES.map((c) => [c, granted.includes(c)])) as Capabilities

describe('company-header: the Company area header (d432ec2c)', () => {
  it('titles the page Company and lists AI Co-workers among its tabs, not Brand, the current one marked', async () => {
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
    await expect.element(page.getByTestId('company-nav-org')).not.toHaveAttribute('aria-current')
    await expect.element(page.getByTestId('company-nav-brand')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('company-nav-members')).toBeVisible()
  })

  it('offers a member only the sections they may open', async () => {
    render(CompanyHeader, { props: { capabilities: caps([]), current: 'org' } })
    await expect
      .element(page.getByTestId('company-nav-org'))
      .toHaveAttribute('aria-current', 'page')
    await expect.element(page.getByTestId('company-nav-members')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('company-nav-company')).not.toBeInTheDocument()
  })

  it("Brand's pages get their own title, without Company's sections (wish 2f3e5c60)", async () => {
    render(CompanyHeader, { props: { capabilities: caps(CAPABILITIES), current: 'brand' } })
    await expect.element(page.getByRole('heading', { level: 1, name: 'Brand' })).toBeVisible()
    await expect.element(page.getByTestId('company-nav')).not.toBeInTheDocument()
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
