import type { PresenceView } from './presence'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { UI_PARITY } from '$lib/kernel/ui-parity'
import PresenceNav from './presence-nav.svelte'
import { SelfPresence, type SelfPresenceFetch } from './self-presence.svelte'

const view = (over: Partial<PresenceView> = {}): PresenceView => ({
  userId: 'bea',
  status: 'online',
  doNotDisturb: false,
  lastSeenAt: '2026-11-13T09:00:00.000Z',
  ...over,
})

const answer = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

function keeper(start: PresenceView | null, fetch: SelfPresenceFetch = vi.fn<SelfPresenceFetch>()) {
  const self = new SelfPresence({ fetch, hidden: () => false })
  if (start) self.receive(start)
  return self
}

const props = (self: SelfPresence) => ({
  self,
  name: 'Bea Member',
  email: 'bea@k.test',
  image: null,
})

describe('presence-nav.svelte (my status at the foot of the main nav — Contribute e4ef6be1)', () => {
  it('shows my name, the status dot on my picture and the status in words', async () => {
    render(PresenceNav, props(keeper(view({ status: 'dnd', doNotDisturb: true }))))
    await expect.element(page.getByTestId('shell-user')).toHaveTextContent('Bea Member')
    await expect
      .element(page.getByTestId('shell-presence-label'))
      .toHaveTextContent('Do not disturb')
    await expect
      .element(page.getByTestId('shell-presence-dot'))
      .toHaveAttribute('data-status', 'dnd')
    await expect
      .element(page.getByTestId('shell-presence-trigger'))
      .toHaveAccessibleName('Your status: Do not disturb. Change status')
  })

  it('opens my status card: the email and the Do not disturb switch, which saves', async () => {
    const fetch = vi.fn<SelfPresenceFetch>(async () =>
      answer({ presence: view({ status: 'dnd', doNotDisturb: true }) }),
    )
    const self = keeper(view(), fetch)
    render(PresenceNav, props(self))
    await page.getByTestId('shell-presence-trigger').click()
    await expect.element(page.getByTestId('shell-presence-email')).toHaveTextContent('bea@k.test')
    const toggle = page.getByRole('switch', { name: 'Do not disturb' })
    await expect.element(toggle).toHaveAttribute('aria-checked', 'false')
    // Its own id (the sidebar is the one place for my status since round 6, X5).
    await expect.element(toggle).toHaveAttribute('id', 'shell-presence-dnd')
    await toggle.click()
    expect(fetch).toHaveBeenCalledWith(
      '/api/messages/presence',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ doNotDisturb: true }) }),
    )
    await expect
      .element(page.getByTestId('shell-presence-label'))
      .toHaveTextContent('Do not disturb')
    await expect.element(toggle).toHaveAttribute('aria-checked', 'true')
  })

  it('a status change from elsewhere shows at once', async () => {
    const self = keeper(view())
    render(PresenceNav, props(self))
    await expect.element(page.getByTestId('shell-presence-label')).toHaveTextContent('Online')
    self.receive(view({ status: 'in_call' }))
    await expect.element(page.getByTestId('shell-presence-label')).toHaveTextContent('In a call')
    await expect
      .element(page.getByTestId('shell-presence-dot'))
      .toHaveAttribute('data-status', 'in_call')
  })

  it('before the first heartbeat answers it says so, with no made-up dot', async () => {
    render(PresenceNav, props(keeper(null)))
    await expect
      .element(page.getByTestId('shell-presence-label'))
      .toHaveTextContent('Checking status…')
    await expect.element(page.getByTestId('shell-presence-dot')).not.toBeInTheDocument()
  })

  it('a status that cannot be loaded is shown, never hidden', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const self = keeper(null, async () => Promise.reject(new TypeError('Failed to fetch')))
    self.beat({ clientId: 'tab-0123456789', state: 'active' })
    render(PresenceNav, props(self))
    await expect
      .element(page.getByTestId('shell-presence-label'))
      .toHaveTextContent('Status unavailable')
    await page.getByTestId('shell-presence-trigger').click()
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Status could not be updated: Failed to fetch')
    await expect
      .element(page.getByRole('button', { name: 'Copy agent instructions' }))
      .toBeInTheDocument()
    err.mockRestore()
  })

  it('Share where I am sits under Do not disturb, says what others see, and saves', async () => {
    const fetch = vi.fn<SelfPresenceFetch>(async () => answer({ presence: { ...view(), shareWhere: false } }))
    const self = keeper(null, fetch)
    self.receive({ ...view(), shareWhere: true })
    render(PresenceNav, props(self))
    await page.getByTestId('shell-presence-trigger').click()
    const share = page.getByRole('switch', { name: 'Share where I am' })
    await expect.element(share).toHaveAttribute('aria-checked', 'true')
    await expect
      .element(share)
      .toHaveAccessibleDescription('Others see which page you’re on; files and chats only if they can open them.')
    await share.click()
    expect(fetch).toHaveBeenCalledWith(
      '/api/messages/presence/where',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ shareWhere: false }) }),
    )
    await expect.element(share).toHaveAttribute('aria-checked', 'false')
  })

  it('a Share where I am that cannot be saved is shown, the switch stays as it was', async () => {
    const fetch = vi.fn<SelfPresenceFetch>(async () =>
      new Response(JSON.stringify({ error: 'tracker down' }), { status: 500, headers: { 'content-type': 'application/json' } }),
    )
    const self = keeper(null, fetch)
    self.receive({ ...view(), shareWhere: true })
    render(PresenceNav, props(self))
    await page.getByTestId('shell-presence-trigger').click()
    const share = page.getByRole('switch', { name: 'Share where I am' })
    await share.click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('tracker down')
    await expect.element(share).toHaveAttribute('aria-checked', 'true')
  })

  it('before the server has said how Share where I am is set, there is no made-up switch', async () => {
    render(PresenceNav, props(keeper(view())))
    await page.getByTestId('shell-presence-trigger').click()
    await expect.element(page.getByRole('switch', { name: 'Do not disturb' })).toBeInTheDocument()
    await expect.element(page.getByTestId('presence-share-where')).not.toBeInTheDocument()
  })

  it('both sidebar switches call the registry tools (messages.set_do_not_disturb, messages.set_share_where) — round 6 X5', async () => {
    const calls: string[] = []
    const fetch = vi.fn<SelfPresenceFetch>(async (url, init) => {
      calls.push(`${url} ${init.method}`)
      return answer({ presence: { ...view({ status: 'dnd', doNotDisturb: true }), shareWhere: true } })
    })
    const self = keeper(null, fetch)
    self.receive({ ...view(), shareWhere: false })
    render(PresenceNav, props(self))
    await page.getByTestId('shell-presence-trigger').click()
    await page.getByRole('switch', { name: 'Do not disturb' }).click()
    await expect.poll(() => calls.length).toBe(1)
    await page.getByRole('switch', { name: /Share where I am/ }).click()
    await expect.poll(() => calls.length).toBe(2)
    expect(calls.map((c) => UI_PARITY[c])).toEqual([
      expect.objectContaining({ tool: 'messages.set_do_not_disturb' }),
      expect.objectContaining({ tool: 'messages.set_share_where' }),
    ])
  })
})
