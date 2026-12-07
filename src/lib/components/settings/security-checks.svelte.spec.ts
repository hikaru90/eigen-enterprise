import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import type { SecurityCheckView, SecurityView } from '$lib/security/types'
import SecurityChecks from './security-checks.svelte'

const check = (id: SecurityCheckView['id'], status: SecurityCheckView['status'], over: Partial<SecurityCheckView> = {}): SecurityCheckView => ({
  id,
  status,
  title: `Title ${id}`,
  found: `Found ${id}`,
  why: 'Why',
  fix: 'Fix',
  href: '/settings/domains',
  listing: false,
  since: status === 'ok' ? null : '2026-12-01T00:00:00.000Z',
  items: [],
  accepted: null,
  ...over,
})
const security: SecurityView = {
  lastCheckedAt: '2026-12-07T06:00:00.000Z',
  running: false,
  counts: { critical: 1, attention: 1, unknown: 1, ok: 1, accepted: 1 },
  checks: [
    check('backups_recent', 'critical', { href: '/settings/backups' }),
    check('keys_unused', 'attention', { items: [{ label: 'Old key (Ana)', detail: 'never used' }] }),
    check('keys_admin', 'attention', { accepted: { at: '2026-12-02T00:00:00.000Z', by: 'Ana', note: 'My laptop' } }),
    check('certificates', 'unknown'),
    check('members_admins', 'ok'),
    check('public_sites', 'ok', { listing: true, items: [{ label: 'www.acme.test', detail: null }] }),
  ],
  history: [],
}
const canOpenPage = (href: string) => href !== '/settings/backups'

describe('security-checks.svelte', () => {
  it('open findings first, each other kind in its own place, what is in order collapsed', async () => {
    render(SecurityChecks, { security, canOpenPage })
    const ids = (testid: string) => [...page.getByTestId(testid).element().querySelectorAll('li[data-testid^=security-check-]')].map((e) => e.getAttribute('data-testid'))
    expect(ids('security-open')).toEqual(['security-check-backups_recent', 'security-check-keys_unused'])
    expect(ids('security-unknown')).toEqual(['security-check-certificates'])
    expect(ids('security-accepted')).toEqual(['security-check-keys_admin'])
    expect(ids('security-public')).toEqual(['security-check-public_sites'])
    expect(ids('security-fine')).toEqual(['security-check-members_admins'])
    expect((page.getByTestId('security-fine').element() as HTMLDetailsElement).open).toBe(false)
    await expect.element(page.getByTestId('security-accepted-note')).toHaveTextContent('My laptop')
    await expect.element(page.getByText('Old key (Ana)')).toBeVisible()
  })

  it('says who can open a page instead of linking into a refusal', async () => {
    render(SecurityChecks, { security, canOpenPage })
    const backups = page.getByTestId('security-check-backups_recent')
    await expect.element(backups.getByTestId('security-owner-page')).toBeVisible()
    expect(backups.getByTestId('security-open-page').elements()).toHaveLength(0)
    await expect.element(page.getByTestId('security-check-keys_unused').getByTestId('security-open-page')).toHaveAttribute('href', '/settings/domains')
  })

  it('accepting asks for a note; what could not be checked cannot be accepted', async () => {
    render(SecurityChecks, { security, canOpenPage })
    expect(page.getByTestId('security-unknown').getByTestId('security-accept').elements()).toHaveLength(0)
    await page.getByTestId('security-check-keys_unused').getByTestId('security-accept').click()
    await expect.element(page.getByRole('textbox', { name: 'Why is this on purpose?' })).toBeRequired()
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect(page.getByTestId('security-accept-form').elements()).toHaveLength(0)
  })

  it('never checked: says so and shows no counts', async () => {
    render(SecurityChecks, { security: { ...security, lastCheckedAt: null, checks: [] }, canOpenPage })
    await expect.element(page.getByTestId('security-last-checked')).toHaveTextContent('Not checked yet.')
    expect(page.getByTestId('security-counts').elements()).toHaveLength(0)
  })
})
