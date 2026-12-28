import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }))
vi.mock('$app/navigation', () => ({ afterNavigate: () => {}, goto: vi.fn() }))
vi.mock('$app/paths', () => ({ base: '', resolve: (p: string) => p }))

import type { PushEnvironment } from '$lib/pwa/push-prompt'
import NotificationBell from './notification-bell.svelte'

const env = (permission: NotificationPermission): PushEnvironment => ({
  serviceWorker: true,
  pushManager: true,
  notification: true,
  permission,
  subscribed: false,
  standalone: false,
})
const readEnv = async () => env('default')

const item = (key: string, unread: boolean) => ({
  key,
  kind: 'question',
  title: 'Ony asks',
  detail: `Question ${key}`,
  href: '/m/memory/questions',
  at: '2026-11-27T10:00:00.000Z',
  unread,
})
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

describe('notification-bell.svelte', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    localStorage.clear()
    vi.stubGlobal('fetch', fetchMock)
    return () => vi.unstubAllGlobals()
  })

  it('shows the unread count on the bell and lists what needs me', async () => {
    fetchMock.mockResolvedValue(ok({ items: [item('question:a', true), item('question:b', false)], mentions: [], reminders: [], releases: [], serverAlerts: [], securityAlerts: [], cloudNotices: [], unread: 1 }))
    render(NotificationBell, { readEnv })
    await expect.element(page.getByTestId('notification-bell-count')).toHaveTextContent('1')
    await page.getByTestId('notification-bell').click()
    await expect.element(page.getByText('Question question:a')).toBeVisible()
    await expect.element(page.getByText('Question question:b')).toBeVisible()
  })

  it('lists mentions with the rest, newest first, and counts them', async () => {
    const mention = { ...item('mention:m1', true), kind: 'mention', title: 'Kim mentioned you in #general', detail: 'hey @bea', href: '/messages?c=c1', at: '2026-11-28T10:00:00.000Z' }
    fetchMock.mockResolvedValue(ok({ items: [item('question:a', true)], mentions: [mention], reminders: [], releases: [], serverAlerts: [], securityAlerts: [], cloudNotices: [], unread: 2 }))
    render(NotificationBell, { readEnv })
    await expect.element(page.getByTestId('notification-bell-count')).toHaveTextContent('2')
    await page.getByTestId('notification-bell').click()
    const rows = page.getByTestId('notification-bell-item')
    await expect.element(rows.nth(0)).toHaveAttribute('data-kind', 'mention')
    await expect.element(rows.nth(0)).toHaveAttribute('href', '/messages?c=c1')
    await expect.element(rows.nth(1)).toHaveAttribute('data-kind', 'question')
    await page.getByTestId('notification-bell-mark-all').click()
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/notifications',
      expect.objectContaining({ body: JSON.stringify({ keys: ['mention:m1', 'question:a'] }) }),
    )
  })

  it('lists due reminders and the release notice with the rest', async () => {
    const reminder = { ...item('reminder:r1:x', true), kind: 'reminder', title: 'Reminder: pay rent', detail: 'pay rent', href: '/m/memory/reminders', at: '2026-11-29T10:00:00.000Z' }
    const release = { ...item('release:1.2.0', true), kind: 'release', title: 'A new release is ready', detail: '1.2.0', href: '/settings/updates', at: '2026-11-28T10:00:00.000Z' }
    fetchMock.mockResolvedValue(ok({ items: [item('question:a', true)], mentions: [], reminders: [reminder], releases: [release], serverAlerts: [], securityAlerts: [], cloudNotices: [], unread: 3 }))
    render(NotificationBell, { readEnv })
    await expect.element(page.getByTestId('notification-bell-count')).toHaveTextContent('3')
    await page.getByTestId('notification-bell').click()
    const rows = page.getByTestId('notification-bell-item')
    await expect.element(rows.nth(0)).toHaveAttribute('data-kind', 'reminder')
    await expect.element(rows.nth(0)).toHaveAttribute('href', '/m/memory/reminders')
    await expect.element(rows.nth(1)).toHaveAttribute('data-kind', 'release')
    await expect.element(rows.nth(1)).toHaveAttribute('href', '/settings/updates')
    await expect.element(rows.nth(2)).toHaveAttribute('data-kind', 'question')
    // What a release asks of people is read in full; other details stay on one line.
    expect(rows.nth(1).getByText('1.2.0', { exact: true }).element().className).not.toContain('truncate')
    expect(rows.nth(2).getByText('Question question:a').element().className).toContain('truncate')
  })

  it('marks all read through the API and the count goes away', async () => {
    fetchMock.mockResolvedValueOnce(ok({ items: [item('question:a', true)], mentions: [], reminders: [], releases: [], serverAlerts: [], securityAlerts: [], cloudNotices: [], unread: 1 }))
    fetchMock.mockResolvedValueOnce(ok({ items: [item('question:a', false)], mentions: [], reminders: [], releases: [], serverAlerts: [], securityAlerts: [], cloudNotices: [], unread: 0 }))
    render(NotificationBell, { readEnv })
    await page.getByTestId('notification-bell').click()
    await page.getByTestId('notification-bell-mark-all').click()
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/notifications',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ keys: ['question:a'] }) }),
    )
    await expect.element(page.getByTestId('notification-bell-count')).not.toBeInTheDocument()
  })

  it('says when nothing needs me, and says a failed load', async () => {
    fetchMock.mockResolvedValueOnce(ok({ items: [], mentions: [], reminders: [], releases: [], serverAlerts: [], securityAlerts: [], cloudNotices: [], unread: 0 }))
    render(NotificationBell, { readEnv })
    await page.getByTestId('notification-bell').click()
    await expect.element(page.getByText('Nothing needs you right now.')).toBeVisible()
  })

  it('a failed load is said, not hidden', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ message: 'db down' }) })
    render(NotificationBell, { readEnv })
    await page.getByTestId('notification-bell').click()
    await expect.element(page.getByText(/db down/)).toBeVisible()
  })

  it('a failed mark names the marking, not the loading', async () => {
    fetchMock.mockResolvedValueOnce(ok({ items: [item('question:a', true)], mentions: [], reminders: [], releases: [], serverAlerts: [], securityAlerts: [], cloudNotices: [], unread: 1 }))
    render(NotificationBell, { readEnv })
    await page.getByTestId('notification-bell').click()
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ message: 'db down' }) })
    await page.getByTestId('notification-bell-mark-all').click()
    await expect.element(page.getByText(/db down/)).toBeVisible()
    await expect.element(page.getByText(/Loading your notifications/)).not.toBeInTheDocument()
  })

  const empty = { items: [], mentions: [], reminders: [], releases: [], serverAlerts: [], securityAlerts: [], cloudNotices: [], unread: 0 }

  it('blocked notifications: a counted row that says how to allow them, until seen', async () => {
    fetchMock.mockResolvedValue(ok(empty))
    render(NotificationBell, { readEnv: async () => env('denied') })
    await expect.element(page.getByTestId('notification-bell-count')).toHaveTextContent('1')
    await page.getByTestId('notification-bell').click()
    const row = page.getByTestId('notification-bell-blocked')
    await expect.element(row).toHaveTextContent('Notifications are blocked')
    await expect.element(row).toHaveTextContent('browser’s settings')
    await expect.element(page.getByText('Nothing needs you right now.')).not.toBeInTheDocument()
    await page.getByTestId('notification-bell-mark-all').click()
    await expect.element(page.getByTestId('notification-bell-count')).not.toBeInTheDocument()
    await expect.element(row).toHaveAttribute('data-unread', 'false')
  })

  it('blocked notifications: the row goes once they are allowed, and a later block counts anew', async () => {
    fetchMock.mockResolvedValue(ok(empty))
    localStorage.setItem('eigenenterprise:push-banner-dismissed:denied', '1')
    let permission: NotificationPermission = 'denied'
    render(NotificationBell, { readEnv: async () => env(permission) })
    await page.getByTestId('notification-bell').click()
    await expect.element(page.getByTestId('notification-bell-blocked')).toHaveAttribute('data-unread', 'false')
    permission = 'default'
    window.dispatchEvent(new Event('focus'))
    await expect.element(page.getByTestId('notification-bell-blocked')).not.toBeInTheDocument()
    permission = 'denied'
    window.dispatchEvent(new Event('focus'))
    await expect.element(page.getByTestId('notification-bell-count')).toHaveTextContent('1')
  })
})

describe('notification-bell.svelte: Cloud notices', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    localStorage.clear()
    vi.stubGlobal('fetch', fetchMock)
    return () => vi.unstubAllGlobals()
  })

  it('lists them with the rest; a problem one is marked urgent; it opens in a new tab', async () => {
    const at = '2026-12-28T06:00:00.000Z'
    const cloud = (id: string, urgent: boolean) => ({ key: `cloud:${id}`, kind: 'cloud', title: urgent ? 'Backup failed' : 'New company', detail: 'acme', href: `/notices/cloud/${id}`, at, unread: true, urgent })
    fetchMock.mockResolvedValue(ok({ items: [], mentions: [], reminders: [], releases: [], serverAlerts: [], securityAlerts: [], cloudNotices: [cloud('a', true), cloud('b', false)], unread: 2 }))
    render(NotificationBell, { readEnv })
    await page.getByTestId('notification-bell').click()
    await expect.element(page.getByText('Backup failed')).toBeVisible()
    await expect.element(page.getByText('New company')).toBeVisible()
    await expect.element(page.getByTestId('notification-bell-urgent')).toHaveTextContent('Urgent')
    expect(page.getByTestId('notification-bell-urgent').elements()).toHaveLength(1)
    const links = page.getByTestId('notification-bell-item').elements()
    expect(links.every((a) => a.getAttribute('target') === '_blank')).toBe(true)
    expect(links.map((a) => a.getAttribute('data-urgent'))).toEqual(['true', null])
  })
})
