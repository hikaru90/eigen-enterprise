import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'

const { gotoMock, fetchMock } = vi.hoisted(() => ({
  gotoMock: vi.fn(),
  fetchMock: vi.fn(),
}))

vi.mock('$app/navigation', () => ({
  goto: gotoMock,
}))

vi.mock('$app/paths', () => ({
  base: '',
  resolve: (path: string) => path,
}))

import type { PresenceView } from '$lib/messages/presence'
import { SelfPresence, type SelfPresenceFetch } from '$lib/messages/self-presence.svelte'
import { UI_PARITY } from '$lib/kernel/ui-parity'
import { LiveCursors } from '$lib/presence/live-cursors.svelte'
import HomeSettingsMenu from './home-settings-menu.svelte'

function okResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  }
}

describe('home-settings-menu.svelte', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock.mockResolvedValue(okResponse({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    window.__eeInstall = { prompt: null, installed: false }
    return () => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
      delete window.__eeInstall
    }
  })

  it('offers the theme switch (Light · Dark · System); picking one stores it on this device', async () => {
    localStorage.removeItem('theme-preference')
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()
    const theme = page.getByTestId('menu-theme-switch')
    await expect
      .element(theme.getByRole('radio', { name: 'System' }))
      .toHaveAttribute('aria-checked', 'true')
    await theme.getByRole('radio', { name: 'Light' }).click()

    expect(localStorage.getItem('theme-preference')).toBe('light')
    await expect
      .element(theme.getByRole('radio', { name: 'Light' }))
      .toHaveAttribute('aria-checked', 'true')
    localStorage.removeItem('theme-preference')
  })

  it('offers Install app, which opens the install dialog and closes the menu', async () => {
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()
    await page.getByTestId('install-app').click()

    await expect.element(page.getByTestId('install-app-dialog')).toBeInTheDocument()
    await expect.element(page.getByTestId('install-app')).not.toBeInTheDocument()
  })

  it('hides Install app inside the installed app', async () => {
    const realMatchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
      query === '(display-mode: standalone)'
        ? ({ ...realMatchMedia(query), matches: true } as MediaQueryList)
        : realMatchMedia(query),
    )
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()

    await expect.element(page.getByTestId('sound-toggle')).toBeInTheDocument()
    await expect.element(page.getByTestId('install-app')).not.toBeInTheDocument()
  })

  it('renders the personal preferences trigger', async () => {
    render(HomeSettingsMenu)

    await expect.element(page.getByRole('button', { name: 'Your preferences' })).toBeInTheDocument()
  })

  it('holds only personal prefs + sign out: no Settings link (main nav owns it, 81319f0e), no restart onboarding (68912711)', async () => {
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()

    await expect.element(page.getByTestId('menu-theme-switch')).toBeInTheDocument()
    await expect.element(page.getByRole('switch', { name: 'Sound' })).toHaveAttribute('aria-checked', 'true')
    await expect.element(page.getByRole('switch', { name: 'Voice' })).toHaveAttribute('aria-checked', 'true')
    await expect.element(page.getByTestId('voice-playback-toggle')).toBeInTheDocument()
    await expect.element(page.getByTestId('sign-out')).toBeInTheDocument()
    await expect.element(page.getByRole('link', { name: 'Settings' })).not.toBeInTheDocument()
    await expect.element(page.getByTestId('restart-onboarding')).not.toBeInTheDocument()
  })

  it('the voice toggle flips the persisted flag — assistant speech is a real choice', async () => {
    window.localStorage.removeItem('ee-voice')
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()
    const voice = page.getByRole('switch', { name: 'Voice' })
    await expect.element(voice).toHaveAttribute('aria-checked', 'true')

    await voice.click()
    await expect.element(voice).toHaveAttribute('aria-checked', 'false')
    expect(window.localStorage.getItem('ee-voice')).toBe('off')

    await voice.click()
    await expect.element(voice).toHaveAttribute('aria-checked', 'true')
    expect(window.localStorage.getItem('ee-voice')).toBeNull()
    window.localStorage.removeItem('ee-voice')
  })

  it('Audio devices, next to the voice toggle, opens the microphone + speaker choice', async () => {
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()
    const toggle = page.getByTestId('audio-devices-toggle')
    await expect.element(toggle).toHaveTextContent('Audio devices')
    expect(page.getByTestId('voice-row').element().nextElementSibling).toBe(toggle.element())
    await expect.element(page.getByTestId('audio-devices')).not.toBeInTheDocument()

    await toggle.click()
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect.element(page.getByRole('group', { name: 'Audio devices' })).toBeInTheDocument()
    await expect.element(page.getByText('Microphone', { exact: true })).toBeInTheDocument()
    await expect.element(page.getByText('Speaker', { exact: true })).toBeInTheDocument()

    await toggle.click()
    await expect.element(page.getByTestId('audio-devices')).not.toBeInTheDocument()
  })

  it('Voice speed and volume, after Audio devices, opens the reading voice controls (74cbc486)', async () => {
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()
    const toggle = page.getByTestId('voice-playback-toggle')
    await expect.element(toggle).toHaveTextContent('Voice speed and volume')
    expect(
      page.getByTestId('audio-devices-toggle').element().compareDocumentPosition(toggle.element()),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    await expect.element(page.getByTestId('voice-playback')).not.toBeInTheDocument()

    await toggle.click()
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect.element(page.getByRole('slider', { name: 'Speed' })).toBeInTheDocument()
    await expect.element(page.getByRole('slider', { name: 'Volume' })).toBeInTheDocument()

    await toggle.click()
    await expect.element(page.getByTestId('voice-playback')).not.toBeInTheDocument()
  })

  it('the sound toggle flips the persisted flag — on by default, off stays off', async () => {
    window.localStorage.removeItem('ee-sound')
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()
    const sound = page.getByRole('switch', { name: 'Sound' })
    await expect.element(sound).toHaveAttribute('aria-checked', 'true')

    await sound.click()
    await expect.element(sound).toHaveAttribute('aria-checked', 'false')
    expect(window.localStorage.getItem('ee-sound')).toBe('off')

    await sound.click()
    await expect.element(sound).toHaveAttribute('aria-checked', 'true')
    expect(window.localStorage.getItem('ee-sound')).toBeNull()
    window.localStorage.removeItem('ee-sound')
  })

  it('sign out posts to the session endpoint and lands on /login', async () => {
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()
    await page.getByTestId('sign-out').click()

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/session/sign-out',
        expect.objectContaining({ method: 'POST', credentials: 'include' }),
      )
      expect(gotoMock).toHaveBeenCalledWith('/login')
    })
  })

  it('fails loud when sign out breaks — the menu shows the error and stays put', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    render(HomeSettingsMenu)

    await page.getByRole('button', { name: 'Your preferences' }).click()
    await page.getByTestId('sign-out').click()

    await expect.element(page.getByText(/Sign out failed \(HTTP 500\)\./)).toBeInTheDocument()
    expect(gotoMock).not.toHaveBeenCalled()
  })

  describe('as my profile card at the foot of the sidebar (owner 2026-12-20; status was Contribute e4ef6be1)', () => {
    const view = (over: Partial<PresenceView> = {}): PresenceView => ({
      userId: 'bea',
      status: 'online',
      doNotDisturb: false,
      lastSeenAt: '2026-11-13T09:00:00.000Z',
      ...over,
    })
    const answer = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    const usage = (spentUsd: number, capUsd: number | null = 1) => ({
      capUsd,
      capApplies: capUsd !== null,
      spentUsd,
      remainingUsd: capUsd === null ? null : Math.max(0, capUsd - spentUsd),
      resetsAt: '2026-12-21T00:00:00.000Z',
    })
    function keeper(start: PresenceView | null, fetch: SelfPresenceFetch = vi.fn<SelfPresenceFetch>()) {
      const self = new SelfPresence({ fetch, hidden: () => false })
      if (start) self.receive(start)
      return self
    }
    const me = (presence: SelfPresence | null) => ({
      me: { name: 'Bea Member', email: 'bea@k.test', image: null, presence },
    })

    beforeEach(() => {
      fetchMock.mockImplementation(async (url: string) =>
        url === '/api/assistant/usage' ? answer(usage(0.25)) : okResponse({ ok: true }),
      )
    })

    it('shows my name, the status dot on my picture and the status in words; the card opens my preferences', async () => {
      render(HomeSettingsMenu, me(keeper(view({ status: 'dnd', doNotDisturb: true }))))
      await expect.element(page.getByTestId('shell-user')).toHaveTextContent('Bea Member')
      await expect.element(page.getByTestId('shell-presence-label')).toHaveTextContent('Do not disturb')
      await expect.element(page.getByTestId('shell-presence-dot')).toHaveAttribute('data-status', 'dnd')
      await page.getByRole('button', { name: /Your preferences/ }).click()
      await expect.element(page.getByTestId('home-settings-menu')).toBeVisible()
      await expect.element(page.getByTestId('shell-presence-email')).toHaveTextContent('bea@k.test')
      await expect.element(page.getByTestId('sign-out')).toBeVisible()
    })

    it('without Messages (no status) it shows my email under my name and no status rows', async () => {
      render(HomeSettingsMenu, me(null))
      await expect.element(page.getByTestId('shell-user')).toHaveTextContent('Bea Member')
      await expect.element(page.getByText('bea@k.test')).toBeInTheDocument()
      await expect.element(page.getByTestId('shell-presence-label')).not.toBeInTheDocument()
      await page.getByTestId('home-settings-trigger').click()
      await expect.element(page.getByTestId('sign-out')).toBeVisible()
      await expect.element(page.getByTestId('presence-dnd')).not.toBeInTheDocument()
    })

    it('the menu reads my AI use today (settings.my_ai_usage) and links to the usage page', async () => {
      render(HomeSettingsMenu, me(null))
      await page.getByTestId('home-settings-trigger').click()
      expect(fetchMock).toHaveBeenCalledWith('/api/assistant/usage', expect.anything())
      await expect.element(page.getByTestId('menu-ai-usage-bars')).toHaveAttribute('aria-valuenow', '25')
      await expect.element(page.getByTestId('menu-ai-usage-bars')).toHaveAttribute('data-zone', 'ok')
      await expect.element(page.getByTestId('menu-ai-usage-note')).toHaveTextContent('$0.25 of $1.00')
      await expect
        .element(page.getByRole('link', { name: 'See usage' }))
        .toHaveAttribute('href', '/settings/ai-usage')
    })

    it('near the cap the meter turns to the red zone', async () => {
      fetchMock.mockImplementation(async () => answer(usage(0.9)))
      render(HomeSettingsMenu, me(null))
      await page.getByTestId('home-settings-trigger').click()
      await expect.element(page.getByTestId('menu-ai-usage-bars')).toHaveAttribute('data-zone', 'near')
    })

    it('an AI use that cannot be read is shown, never hidden', async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url === '/api/assistant/usage' ? new Response(null, { status: 503 }) : okResponse({ ok: true }),
      )
      render(HomeSettingsMenu, me(null))
      await page.getByTestId('home-settings-trigger').click()
      await expect.element(page.getByTestId('menu-ai-usage')).toHaveTextContent('HTTP 503')
    })

    it('the Do not disturb switch saves, and the card says so', async () => {
      const fetch = vi.fn<SelfPresenceFetch>(async () => answer({ presence: view({ status: 'dnd', doNotDisturb: true }) }))
      render(HomeSettingsMenu, me(keeper(view(), fetch)))
      await page.getByTestId('home-settings-trigger').click()
      const toggle = page.getByRole('switch', { name: 'Do not disturb' })
      await expect.element(toggle).toHaveAttribute('aria-checked', 'false')
      await expect.element(toggle).toHaveAttribute('id', 'shell-presence-dnd')
      await toggle.click()
      expect(fetch).toHaveBeenCalledWith(
        '/api/messages/presence',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ doNotDisturb: true }) }),
      )
      await expect.element(page.getByTestId('shell-presence-label')).toHaveTextContent('Do not disturb')
      await expect.element(toggle).toHaveAttribute('aria-checked', 'true')
    })

    it('a status change from elsewhere shows at once', async () => {
      const self = keeper(view())
      render(HomeSettingsMenu, me(self))
      await expect.element(page.getByTestId('shell-presence-label')).toHaveTextContent('Online')
      self.receive(view({ status: 'in_call' }))
      await expect.element(page.getByTestId('shell-presence-label')).toHaveTextContent('In a call')
      await expect.element(page.getByTestId('shell-presence-dot')).toHaveAttribute('data-status', 'in_call')
    })

    it('before the first heartbeat answers it says so, with no made-up dot', async () => {
      render(HomeSettingsMenu, me(keeper(null)))
      await expect.element(page.getByTestId('shell-presence-label')).toHaveTextContent('Checking status…')
      await expect.element(page.getByTestId('shell-presence-dot')).not.toBeInTheDocument()
    })

    it('a status that cannot be loaded is shown, never hidden', async () => {
      const err = vi.spyOn(console, 'error').mockImplementation(() => {})
      const self = keeper(null, async () => Promise.reject(new TypeError('Failed to fetch')))
      self.beat({ clientId: 'tab-0123456789', state: 'active' })
      render(HomeSettingsMenu, me(self))
      await expect.element(page.getByTestId('shell-presence-label')).toHaveTextContent('Status unavailable')
      await page.getByTestId('home-settings-trigger').click()
      await expect
        .element(page.getByRole('alert').filter({ hasText: 'Status could not be updated' }))
        .toHaveTextContent('Status could not be updated: Failed to fetch')
      err.mockRestore()
    })

    it('Share where I am sits under Do not disturb, says what others see, and saves', async () => {
      const fetch = vi.fn<SelfPresenceFetch>(async () => answer({ presence: { ...view(), shareWhere: false } }))
      const self = keeper(null, fetch)
      self.receive({ ...view(), shareWhere: true })
      render(HomeSettingsMenu, me(self))
      await page.getByTestId('home-settings-trigger').click()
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
      render(HomeSettingsMenu, me(self))
      await page.getByTestId('home-settings-trigger').click()
      const share = page.getByRole('switch', { name: 'Share where I am' })
      await share.click()
      await expect.element(page.getByRole('alert').filter({ hasText: 'tracker down' })).toBeInTheDocument()
      await expect.element(share).toHaveAttribute('aria-checked', 'true')
    })

    it('before the server has said how Share where I am is set, there is no made-up switch', async () => {
      render(HomeSettingsMenu, me(keeper(view())))
      await page.getByTestId('home-settings-trigger').click()
      await expect.element(page.getByRole('switch', { name: 'Do not disturb' })).toBeInTheDocument()
      await expect.element(page.getByTestId('presence-share-where')).not.toBeInTheDocument()
    })

    function cursorsWith(save: (shared: boolean) => Promise<Response>, sharing = true) {
      return new LiveCursors(
        {
          open: () => ({ readyState: 1, addEventListener: () => {}, close: () => {} }),
          post: async () => answer({ shared: true }),
          save,
          now: () => 0,
          onError: () => {},
        },
        sharing,
      )
    }

    it('Disable mouse movement sharing is off until switched on, then nothing of my pointer is shared', async () => {
      const save = vi.fn(async (shared: boolean) => answer({ cursor: { shared } }))
      const cursors = cursorsWith(save)
      const props = me(keeper(view()))
      render(HomeSettingsMenu, { ...props, me: { ...props.me, cursors } })
      await page.getByTestId('home-settings-trigger').click()
      const off = page.getByRole('switch', { name: 'Disable mouse movement sharing' })
      await expect.element(off).toHaveAttribute('aria-checked', 'false')
      await off.click()
      expect(save).toHaveBeenCalledWith(false)
      await expect.element(off).toHaveAttribute('aria-checked', 'true')
      expect(cursors.sharing).toBe(false)
    })

    it('a mouse movement switch that cannot be saved is shown and stays as it was', async () => {
      const cursors = cursorsWith(async () => new Response('', { status: 500 }))
      const props = me(keeper(view()))
      render(HomeSettingsMenu, { ...props, me: { ...props.me, cursors } })
      await page.getByTestId('home-settings-trigger').click()
      const off = page.getByRole('switch', { name: 'Disable mouse movement sharing' })
      await off.click()
      await expect.element(page.getByRole('alert').filter({ hasText: 'HTTP 500' })).toBeInTheDocument()
      await expect.element(off).toHaveAttribute('aria-checked', 'false')
    })

    it('both status switches call the registry tools (messages.set_do_not_disturb, messages.set_share_where) — round 6 X5', async () => {
      const calls: string[] = []
      const fetch = vi.fn<SelfPresenceFetch>(async (url, init) => {
        calls.push(`${url} ${init.method}`)
        return answer({ presence: { ...view({ status: 'dnd', doNotDisturb: true }), shareWhere: true } })
      })
      const self = keeper(null, fetch)
      self.receive({ ...view(), shareWhere: false })
      render(HomeSettingsMenu, me(self))
      await page.getByTestId('home-settings-trigger').click()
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
})
