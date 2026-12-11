import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import type { MyWorkItem } from '../../../../../lib/core-modules/memory/my-work-tools'
import MyWorkList from './my-work-list.svelte'

const items: MyWorkItem[] = [
  { source: 'reminder', id: 'r1', title: 'Timesheet', from: null, when: '2026-12-02T08:00:00.000Z', href: '/m/memory/reminders' },
  { source: 'follow_up', id: 'c1', title: 'Carla Weiss: Send the deck', from: null, when: '2026-12-03', href: '/m/email/people/c1' },
  { source: 'assigned', id: 'a1', title: 'Check the invoice', from: 'Ana', when: '2026-12-04', href: '/m/memory/projects#assigned' },
  { source: 'handover', id: 'e1', title: 'billing: Run billing monthly.', from: 'Ben leaves', when: null, href: '/m/memory/projects#assigned' },
]

describe('Projects › Tasks: everything assigned to me (wish b3333130)', () => {
  it('lists every item with where it comes from, who from, its day, and a link to it', async () => {
    render(MyWorkList, { myWork: { items, unavailable: [] } })
    await expect.element(page.getByRole('heading', { name: 'Everything assigned to you' })).toBeInTheDocument()
    const rows = page.getByTestId('my-work-row')
    await expect.element(rows.nth(0)).toHaveTextContent(/Reminder/)
    await expect.element(rows.nth(0)).toHaveTextContent(/2026-12-02/)
    await expect.element(rows.nth(1)).toHaveTextContent(/Follow-up/)
    await expect.element(rows.nth(2)).toHaveTextContent(/Assigned task.*from Ana/)
    await expect.element(rows.nth(3)).toHaveTextContent(/Handover.*from Ben leaves/)
    await expect.element(page.getByRole('link', { name: /Carla Weiss: Send the deck/ })).toHaveAttribute('href', '/m/email/people/c1')
    await expect.element(page.getByRole('link', { name: /Timesheet/ })).toHaveAttribute('href', '/m/memory/reminders')
  })

  it('says when nothing is assigned, and still offers reminders', async () => {
    render(MyWorkList, { myWork: { items: [], unavailable: [] } })
    await expect.element(page.getByText('Nothing is assigned to you right now.')).toBeInTheDocument()
    await expect.element(page.getByRole('link', { name: 'Manage reminders' })).toHaveAttribute('href', '/m/memory/reminders')
  })

  it('names a source whose plugin is off', async () => {
    render(MyWorkList, { myWork: { items, unavailable: [{ source: 'follow_up', reason: 'Contacts is off' }] } })
    await expect.element(page.getByTestId('my-work-unavailable')).toHaveTextContent(/Follow-up: its plugin is off/)
  })
})
