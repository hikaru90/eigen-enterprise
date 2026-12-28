import { createRawSnippet } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import { SelfPresence } from '$lib/messages/self-presence.svelte'
import type { EmbedPayload } from '$lib/module-host/embed'
import { CompanyPresence } from '$lib/presence/company-presence.svelte'
import type { WhereReport } from '$lib/presence/where'
import { buildShellNav } from '$lib/shell/nav'
import { SIDEBAR_COLLAPSED_KEY, SIDEBAR_INACTIVE_OPEN_KEY } from '$lib/shell/sidebar-pref'
import AppShell from './app-shell.svelte'
import { PANEL_SESSION_KEY } from './assistant/panel-session'

const capabilities = Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Capabilities

const nav = buildShellNav(
  [
    { id: 'website', name: 'Website' },
    { id: 'email', name: 'Email' },
    { id: 'brand', name: 'Brand' },
    { id: 'repo', name: 'Repo' },
    { id: 'memory', name: 'Memory' },
    { id: 'calls', name: 'Calls' },
  ],
  new Map([
    ['website', true],
    ['email', true],
    ['memory', true],
    ['calls', true],
  ]),
  capabilities,
)

const children = createRawSnippet(() => ({ render: () => '<p>Page body</p>' }))

// The top bar's "Make a wish" button is the Make a wish module's embed (contribute.wish-button):
// its server render here, its island a no-op (the button itself: modules/contribute/components).
vi.mock('$lib/module-host/island-public-env', () => ({ publicEnv: {} }))
vi.mock('$lib/module-host/island-host-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/module-host/island-host-api')>()),
  importIslandEntry: async () => ({ hydrate: () => ({ update: () => {}, destroy: () => {} }) }),
}))
const wish: EmbedPayload = {
  id: 'contribute',
  version: '1.0.0',
  embed: 'contribute.wish-button',
  client: '/_modules/contribute/1.0.0/client/wish-button.js',
  css: [],
  html: '<button type="button" data-testid="contribute-trigger" aria-label="Make a wish: propose an improvement">Make a wish</button>',
  head: '',
  props: {
    data: {},
    layoutData: [],
    form: null,
    url: 'http://x/m/website',
    params: {},
    status: 200,
  },
}
const WISH = '[data-embed="contribute.wish-button"]'

function renderShell(
  pathname = '/m/website',
  user: { name: string; email: string; image?: string | null } = {
    name: 'Alex',
    email: 'alex@k.test',
  },
  companyLogo: string | null = null,
  presence: SelfPresence | null = null,
  assistant = true,
) {
  return render(AppShell, {
    shell: { companyName: 'Kindred Digital Labs', companyLogo, capabilities, nav, assistant, wish },
    pathname,
    user,
    presence,
    children,
  })
}

describe('app-shell.svelte', () => {
  beforeEach(() => {
    localStorage.removeItem(SIDEBAR_COLLAPSED_KEY)
    localStorage.removeItem(SIDEBAR_INACTIVE_OPEN_KEY)
    sessionStorage.removeItem(PANEL_SESSION_KEY)
  })

  it('shows the company, the nav from the registry, the user and the page', async () => {
    renderShell()
    await expect
      .element(page.getByTestId('shell-company').first())
      .toHaveTextContent('Kindred Digital Labs')
    await expect
      .element(page.getByTestId('shell-company-link').first())
      .toHaveAttribute('href', '/')
    await expect
      .element(page.getByTestId('shell-nav-website').first())
      .toHaveAttribute('href', '/m/website')
    await expect
      .element(page.getByTestId('shell-nav-email').first())
      .toHaveAttribute('href', '/m/email')
    // Memory is Projects (wish b3333130); Calls (8961da08) and Brand (2f3e5c60) have their own entry.
    await expect.element(page.getByTestId('shell-nav-memory').first()).toHaveTextContent('Projects')
    await expect
      .element(page.getByTestId('shell-nav-calls').first())
      .toHaveAttribute('href', '/calls')
    await expect.element(page.getByTestId('shell-nav-calls').first()).toHaveTextContent('Calls')
    await expect.element(page.getByTestId('shell-nav-brand').first()).toHaveAttribute('href', '/brand')
    // Switched off: listed in the "Not active" group after the active entries, no "Off" chip.
    await expect.element(page.getByTestId('shell-nav-repo').first()).toHaveTextContent('Repo')
    await expect.element(page.getByTestId('shell-nav-repo').first()).not.toHaveTextContent('Off')
    await expect
      .element(page.getByTestId('shell-nav-settings').first())
      .toHaveAttribute('href', '/settings')
    await expect.element(page.getByTestId('shell-user').first()).toHaveTextContent('Alex')
    await expect.element(page.getByText('Page body')).toBeInTheDocument()
  })

  it('shows a live count pill on a nav entry, hidden at 0 (wish f397009a)', async () => {
    const r = render(AppShell, {
      shell: { companyName: 'K', companyLogo: null, capabilities, nav, assistant: true },
      pathname: '/m/website',
      user: { name: 'Alex', email: 'alex@k.test' },
      presence: null,
      navCounts: { email: 4, website: 0 },
      children,
    })
    await expect.element(page.getByTestId('shell-nav-count-email').first()).toHaveTextContent('4')
    await expect.element(page.getByTestId('shell-nav-count-website')).not.toBeInTheDocument()
    await r.rerender({ navCounts: { email: 0 } })
    await expect.element(page.getByTestId('shell-nav-count-email')).not.toBeInTheDocument()
  })

  it('a count pill shows 99 at most and is not coral; its words keep the real count (owner, 2026-12-20)', async () => {
    render(AppShell, {
      shell: { companyName: 'K', companyLogo: null, capabilities, nav, assistant: true },
      pathname: '/m/email',
      user: { name: 'Alex', email: 'alex@k.test' },
      presence: null,
      navCounts: { email: 128, calls: 2 },
      children,
    })
    const email = page.getByTestId('shell-nav-count-email').first()
    await expect.element(email).toHaveTextContent('99')
    await expect.element(email).toHaveAttribute('aria-label', '128 unread')
    // Every row that has one shows it, not only the current row.
    await expect.element(page.getByTestId('shell-nav-count-calls').first()).toHaveTextContent('2')
    for (const pill of [email.element(), page.getByTestId('shell-nav-count-calls').first().element()])
      expect(pill.className).not.toMatch(/coral/)
    // The current row is the black pill alone: no coral dot beside it.
    expect(page.getByTestId('shell-nav-email').first().element().querySelector('.bg-coral')).toBeNull()
  })

  it('an entry that needs me without a number gets a "!" pill (navAttention)', async () => {
    render(AppShell, {
      shell: { companyName: 'K', companyLogo: null, capabilities, nav, assistant: true },
      pathname: '/m/email',
      user: { name: 'Alex', email: 'alex@k.test' },
      presence: null,
      navAttention: ['website'],
      children,
    })
    const pill = page.getByTestId('shell-nav-attention-website').first()
    await expect.element(pill).toHaveTextContent('!')
    await expect.element(pill).toHaveAttribute('aria-label', 'Needs your attention')
  })

  describe('the "Not active" group (owner, 2026-12-20)', () => {
    it('lists the switched-off modules after the active ones, opens and closes, and remembers it', async () => {
      renderShell('/m/website')
      const toggle = page.getByTestId('shell-nav-inactive-toggle').first()
      await expect.element(toggle).toHaveTextContent('Not active')
      await expect.element(toggle).toHaveTextContent('2')
      await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect
        .element(page.getByTestId('shell-nav-inactive').first().getByTestId('shell-nav-repo'))
        .toBeInTheDocument()
      // The active list holds only active entries.
      expect(
        page.getByTestId('shell-nav').first().element().querySelector('[data-testid="shell-nav-repo"]'),
      ).toBeNull()
      await toggle.click()
      await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect.element(page.getByTestId('shell-nav-repo')).not.toBeInTheDocument()
      expect(localStorage.getItem(SIDEBAR_INACTIVE_OPEN_KEY)).toBe('0')
    })

    it('closed, it still shows the switched-off entry I am on', async () => {
      localStorage.setItem(SIDEBAR_INACTIVE_OPEN_KEY, '0')
      renderShell('/m/repo')
      await expect
        .element(page.getByTestId('shell-nav-inactive-toggle').first())
        .toHaveAttribute('aria-expanded', 'false')
      await expect.element(page.getByTestId('shell-nav-repo').first()).toHaveAttribute('aria-current', 'page')
    })

    it('pins Settings at the foot, outside the scrolling list', async () => {
      renderShell()
      const pinned = page.getByTestId('shell-nav-pinned').first()
      await expect.element(pinned.getByTestId('shell-nav-settings')).toBeInTheDocument()
      expect(
        page.getByTestId('shell-nav-scroll').first().element().querySelector('[data-testid="shell-nav-settings"]'),
      ).toBeNull()
    })
  })

  it('has no Assistant, Overview or Agent entry (the top bar and the company badge replace them)', async () => {
    renderShell()
    for (const id of ['chat', 'overview', 'agent']) {
      await expect.element(page.getByTestId(`shell-nav-${id}`)).not.toBeInTheDocument()
    }
    await expect.element(page.getByTestId('assistant-bar-input')).toBeInTheDocument()
  })

  describe('with the Assistant switched off (round 5: off means off)', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('has no assistant field, toggle or panel, and ⌘K opens nothing; the menu, Make a wish and the page stay', async () => {
      const fetchSpy = vi.fn(async () => new Response('{}', { status: 500 }))
      vi.stubGlobal('fetch', fetchSpy)
      renderShell('/m/website', undefined, null, null, false)
      await expect.element(page.getByText('Page body')).toBeInTheDocument()
      const topbar = page.getByTestId('shell-topbar')
      await expect.element(topbar.getByTestId('contribute-trigger')).toBeInTheDocument()
      await expect.element(topbar.getByTestId('shell-menu-toggle')).toBeInTheDocument()
      await expect.element(page.getByTestId('assistant-bar')).not.toBeInTheDocument()
      await expect.element(page.getByTestId('assistant-toggle')).not.toBeInTheDocument()
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }),
      )
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))
      await expect.element(page.getByTestId('assistant-panel')).not.toBeInTheDocument()
      // Nothing of the assistant is loaded or spoken to.
      const urls = fetchSpy.mock.calls.map((c) => String((c as unknown[])[0]))
      expect(
        urls.filter((u) => u.startsWith('/api/assistant') || u.startsWith('/api/chat')),
      ).toEqual([])
      // The Make a wish button still sits at the top right.
      expect(topbar.element().lastElementChild?.matches(WISH)).toBe(true)
    })
  })

  it('places the Make a wish button (the contribute.wish-button embed) at the top right of the top bar', async () => {
    renderShell()
    const topbar = page.getByTestId('shell-topbar')
    const trigger = topbar.getByTestId('contribute-trigger')
    await expect.element(trigger).toHaveAccessibleName('Make a wish: propose an improvement')
    const bar = topbar.element()
    expect(bar.lastElementChild?.matches(WISH)).toBe(true)
    expect(bar.lastElementChild?.contains(trigger.element())).toBe(true)
  })

  it('has no Make a wish button while the Make a wish module is not loaded', async () => {
    render(AppShell, {
      shell: {
        companyName: 'K',
        companyLogo: null,
        capabilities,
        nav,
        assistant: true,
        wish: null,
      },
      pathname: '/m/website',
      user: { name: 'Alex', email: 'alex@k.test' },
      presence: null,
      children,
    })
    await expect.element(page.getByTestId('shell-topbar')).toBeInTheDocument()
    await expect.element(page.getByTestId('contribute-trigger')).not.toBeInTheDocument()
  })

  it('marks the current page', async () => {
    renderShell('/m/website')
    await expect
      .element(page.getByTestId('shell-nav-website').first())
      .toHaveAttribute('aria-current', 'page')
    await expect
      .element(page.getByTestId('shell-company-link').first())
      .not.toHaveAttribute('aria-current')
  })

  it('the company badge is the dashboard link, current on /', async () => {
    renderShell('/')
    await expect
      .element(page.getByTestId('shell-company-link').first())
      .toHaveAttribute('aria-current', 'page')
    await expect
      .element(page.getByTestId('shell-nav-website').first())
      .not.toHaveAttribute('aria-current')
  })

  it('shows the company logo at the top left once one is set, else the initial', async () => {
    renderShell('/', undefined, '/api/company/logo/abc')
    await expect
      .element(page.getByTestId('shell-company-logo').first())
      .toHaveAttribute('src', '/api/company/logo/abc')
    await expect.element(page.getByTestId('shell-company-badge')).not.toBeInTheDocument()
    await expect
      .element(page.getByTestId('shell-company').first())
      .toHaveTextContent('Kindred Digital Labs')
  })

  it('shows the initial badge without a logo', async () => {
    renderShell('/')
    await expect.element(page.getByTestId('shell-company-badge').first()).toHaveTextContent('K')
    await expect.element(page.getByTestId('shell-company-logo')).not.toBeInTheDocument()
  })

  const PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
  it("shows the member's picture when there is one, else the initial", async () => {
    // A picture that really loads: the kit's avatar reports one only once it has (a 404 stays the initial).
    renderShell('/m/website', {
      name: 'Alex',
      email: 'alex@k.test',
      image: PICTURE,
    })
    await expect
      .element(page.getByTestId('shell-user-avatar').first())
      .toHaveAttribute('data-has-image', 'true')
    expect(page.getByTestId('shell-user-avatar').first().element().querySelector('img')?.getAttribute('src')).toBe(
      PICTURE,
    )
    await expect.element(page.getByTestId('shell-user-initial')).not.toBeInTheDocument()
  })

  it('shows the initial without a picture', async () => {
    renderShell()
    await expect.element(page.getByTestId('shell-user-initial').first()).toHaveTextContent('A')
    await expect.element(page.getByTestId('shell-user-avatar')).not.toBeInTheDocument()
  })

  it('opens and closes the phone drawer from the top bar', async () => {
    renderShell()
    await expect.element(page.getByTestId('shell-drawer')).not.toBeInTheDocument()
    await page.getByTestId('shell-menu-toggle').click({ force: true })
    await expect.element(page.getByTestId('shell-drawer')).toBeInTheDocument()
    await page.getByTestId('shell-menu-toggle').click({ force: true })
    await expect.element(page.getByTestId('shell-drawer')).not.toBeInTheDocument()
  })

  it('the phone menu opens Help from eigenEnterprise and closes itself (the bubble is not drawn there)', async () => {
    const onHelp = vi.fn()
    render(AppShell, {
      shell: { companyName: 'Kindred Digital Labs', companyLogo: null, capabilities, nav, assistant: true, wish },
      pathname: '/m/website',
      user: { name: 'Alex', email: 'alex@k.test' },
      presence: null,
      onHelp,
      children,
    })
    await page.getByTestId('shell-menu-toggle').click({ force: true })
    const help = page.getByTestId('shell-drawer').getByRole('button', { name: 'Help from eigenEnterprise' })
    await expect.element(help).toBeInTheDocument()
    // No CSS here (vitest.browser.config.ts): the drawer's foot lies outside the viewport.
    ;(help.element() as HTMLElement).click()
    expect(onHelp).toHaveBeenCalledOnce()
    await expect.element(page.getByTestId('shell-drawer')).not.toBeInTheDocument()
  })

  it('Marketing is a named group once two of its entries are active, in the rail too (wish 2f3e5c60)', async () => {
    const marketing = buildShellNav(
      [
        { id: 'email', name: 'Email' },
        { id: 'brand', name: 'Brand' },
        { id: 'search-console', name: 'Search Console' },
      ],
      new Map([
        ['email', true],
        ['brand', true],
        ['search-console', true],
      ]),
      capabilities,
    )
    render(AppShell, {
      shell: { companyName: 'K', companyLogo: null, capabilities, nav: marketing, assistant: true },
      pathname: '/brand/material',
      user: { name: 'Alex', email: 'alex@k.test' },
      presence: null,
      onHelp: () => {},
      children,
    })
    const group = page.getByRole('list', { name: 'Marketing' })
    await expect.element(group.getByTestId('shell-nav-brand')).toHaveAttribute('aria-current', 'page')
    await expect.element(group.getByTestId('shell-nav-search-console')).toBeInTheDocument()
    await expect.element(page.getByTestId('shell-nav').getByTestId('shell-nav-brand')).not.toBeInTheDocument()
    await page.getByTestId('shell-sidebar-toggle').click({ force: true })
    await expect.element(group.getByRole('link', { name: 'Search Console' })).toBeInTheDocument()
    // The rail keeps Help as well (a phone on its side has the docked sidebar, wish 1fd889d3).
    await expect.element(page.getByRole('button', { name: 'Help from eigenEnterprise' })).toBeInTheDocument()
  })

  it('has no Help row without a help chat', async () => {
    renderShell()
    await page.getByTestId('shell-menu-toggle').click({ force: true })
    await expect.element(page.getByTestId('shell-drawer')).toBeInTheDocument()
    expect(page.getByTestId('shell-help').elements()).toHaveLength(0)
  })

  describe('scrolling sideways pulls in the sides (owner, 2026-11-23)', () => {
    /** A one-finger flick across the element, as touch events. */
    const flick = async (testid: string, from: number, to: number) => {
      const el = (await page.getByTestId(testid).elements())[0]
      const at = (x: number) => new Touch({ identifier: 7, target: el, clientX: x, clientY: 400 })
      const steps = [
        ['touchstart', from],
        ['touchmove', (from + to) / 2],
        ['touchend', to],
      ] as const
      for (const [type, x] of steps) {
        const t = at(x)
        el.dispatchEvent(
          new TouchEvent(type, {
            touches: type === 'touchend' ? [] : [t],
            changedTouches: [t],
            bubbles: true,
            cancelable: true,
          }),
        )
      }
    }
    /** A trackpad gesture over the element: a burst of wheel events. */
    const scroll = async (testid: string, deltaX: number, deltaY = 0) => {
      const el = (await page.getByTestId(testid).elements())[0]
      const events = [0, 1, 2, 3].map(
        () => new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true }),
      )
      for (const e of events) el.dispatchEvent(e)
      // A pause ends the gesture.
      await new Promise((r) => setTimeout(r, 300))
      return events
    }

    it('on phones a flick right anywhere opens the drawer, left closes it; left again opens the assistant, right closes it', async () => {
      renderShell()
      await flick('shell-content', 60, 300)
      await expect.element(page.getByTestId('shell-drawer')).toBeInTheDocument()
      await flick('shell-drawer', 240, 40)
      await expect.element(page.getByTestId('shell-drawer')).not.toBeInTheDocument()
      await flick('shell-content', 300, 60)
      await expect.element(page.getByTestId('assistant-panel')).toBeInTheDocument()
      await expect.element(page.getByTestId('shell-drawer')).not.toBeInTheDocument()
      await flick('assistant-panel', 60, 300)
      await expect.element(page.getByTestId('assistant-panel')).not.toBeInTheDocument()
    })

    it('on phones the drawer follows the finger in, and eases back out when let go short (Contribute 1bb6c0e5)', async () => {
      renderShell()
      const el = (await page.getByTestId('shell-content').elements())[0]
      const touch = (type: string, x: number) => {
        const t = new Touch({ identifier: 9, target: el, clientX: x, clientY: 400 })
        el.dispatchEvent(
          new TouchEvent(type, {
            touches: type === 'touchend' ? [] : [t],
            changedTouches: [t],
            bubbles: true,
            cancelable: true,
          }),
        )
      }
      touch('touchstart', 20)
      touch('touchmove', 40)
      touch('touchmove', 120)
      const drawer = page.getByTestId('shell-drawer')
      await expect.element(drawer).toBeInTheDocument()
      const width = Math.min(288, window.innerWidth * 0.85)
      await expect
        .element(drawer)
        .toHaveStyle({ transform: `matrix(1, 0, 0, 1, ${100 - width}, 0)` })
      // Back and let go short of a swipe: it eases back out and goes.
      touch('touchmove', 50)
      await expect
        .element(drawer)
        .toHaveStyle({ transform: `matrix(1, 0, 0, 1, ${30 - width}, 0)` })
      touch('touchend', 50)
      await expect.element(drawer).not.toBeInTheDocument()
    })

    it('on phones a swipe that lands eases the dragged drawer the rest of the way open', async () => {
      renderShell()
      const el = (await page.getByTestId('shell-content').elements())[0]
      const touch = (type: string, x: number) => {
        const t = new Touch({ identifier: 9, target: el, clientX: x, clientY: 400 })
        el.dispatchEvent(
          new TouchEvent(type, {
            touches: type === 'touchend' ? [] : [t],
            changedTouches: [t],
            bubbles: true,
            cancelable: true,
          }),
        )
      }
      touch('touchstart', 20)
      touch('touchmove', 40)
      touch('touchmove', 140)
      touch('touchend', 140)
      const drawer = page.getByTestId('shell-drawer')
      await expect.element(drawer).toBeInTheDocument()
      // The ease ends by clearing the inline transform (translateX(0) while easing, none once
      // settled), so wait for it to settle and then check the drawer rests fully open.
      const node = (await drawer.elements())[0] as HTMLElement
      await expect.poll(() => node.style.transform, { timeout: 1_500 }).toBe('')
      await expect.element(drawer).toBeInTheDocument()
      expect(Math.round(node.getBoundingClientRect().left)).toBe(0)
    })

    it('leaves vertical flicks and a container that scrolls sideways alone', async () => {
      renderShell()
      const content = (await page.getByTestId('shell-content').elements())[0]
      content.insertAdjacentHTML(
        'beforeend',
        '<div data-testid="wide" style="overflow-x:auto;width:200px"><div style="width:800px;height:40px"></div></div>',
      )
      await flick('wide', 300, 60)
      await expect.element(page.getByTestId('assistant-panel')).not.toBeInTheDocument()
      // Scrolled to its start, it no longer takes a flick right: that one opens the drawer.
      await flick('wide', 60, 300)
      await expect.element(page.getByTestId('shell-drawer')).toBeInTheDocument()
    })

    it('leaves touches on an element with its own swipe alone (the calendar pages by swiping)', async () => {
      renderShell()
      const content = (await page.getByTestId('shell-content').elements())[0]
      content.insertAdjacentHTML(
        'beforeend',
        '<div data-testid="own" data-own-swipe style="height:40px"></div>',
      )
      await flick('own', 60, 300)
      await flick('own', 300, 60)
      await expect.element(page.getByTestId('shell-drawer')).not.toBeInTheDocument()
      await expect.element(page.getByTestId('assistant-panel')).not.toBeInTheDocument()
    })

    it('on desktop a horizontal trackpad scroll moves no side and is left to the browser (owner, 2026-12-21)', async () => {
      await page.viewport(1280, 800)
      try {
        renderShell()
        const column = (await page.getByTestId('shell-column').elements())[0] as HTMLElement
        const left = await scroll('shell-content', 40)
        expect(left.some((e) => e.defaultPrevented)).toBe(false)
        await expect.element(page.getByTestId('assistant-panel')).not.toBeInTheDocument()
        expect(column.style.transform).toBe('')

        await page.getByTestId('shell-sidebar-toggle').click()
        await expect
          .element(page.getByTestId('shell-sidebar'))
          .toHaveAttribute('data-collapsed', 'true')
        const right = await scroll('shell-content', -40)
        expect(right.some((e) => e.defaultPrevented)).toBe(false)
        await expect
          .element(page.getByTestId('shell-sidebar'))
          .toHaveAttribute('data-collapsed', 'true')
        expect(column.style.transform).toBe('')
      } finally {
        await page.viewport(414, 896)
      }
    })

    it('on phones a partial touch drag pulls the drawer itself, not a peek of the page, and lets it go on cancel', async () => {
      await page.viewport(414, 896)
      renderShell()
      const content = (await page.getByTestId('shell-content').elements())[0]
      const column = (await page.getByTestId('shell-column').elements())[0] as HTMLElement
      const touchAt = (x: number) =>
        new Touch({ identifier: 9, target: content, clientX: x, clientY: 400 })

      const startTouch = touchAt(60)
      content.dispatchEvent(
        new TouchEvent('touchstart', {
          touches: [startTouch],
          changedTouches: [startTouch],
          bubbles: true,
          cancelable: true,
        }),
      )
      const moveTouch = touchAt(105)
      content.dispatchEvent(
        new TouchEvent('touchmove', {
          touches: [moveTouch],
          changedTouches: [moveTouch],
          bubbles: true,
          cancelable: true,
        }),
      )

      await expect.element(page.getByTestId('shell-drawer')).toBeInTheDocument()
      expect(column.style.transform).toBe('')

      const endTouch = touchAt(105)
      content.dispatchEvent(
        new TouchEvent('touchend', {
          touches: [],
          changedTouches: [endTouch],
          bubbles: true,
          cancelable: true,
        }),
      )
      await expect.poll(() => column.style.transform, { timeout: 1_500 }).toBe('')
      await expect.element(page.getByTestId('shell-drawer')).not.toBeInTheDocument()
    })
  })

  describe('my status at the foot of the nav (Contribute e4ef6be1)', () => {
    const dnd = () => {
      const self = new SelfPresence({
        fetch: async () => new Response(null, { status: 500 }),
        hidden: () => false,
      })
      self.receive({ userId: 'alex', status: 'dnd', doNotDisturb: true, lastSeenAt: null })
      return self
    }

    it('shows it bottom-left on every page while Messages is on', async () => {
      renderShell('/m/website', { name: 'Alex', email: 'alex@k.test' }, null, dnd())
      const sidebar = page.getByTestId('shell-sidebar')
      await expect
        .element(sidebar.getByTestId('shell-presence-label'))
        .toHaveTextContent('Do not disturb')
      await expect
        .element(sidebar.getByTestId('shell-presence-dot'))
        .toHaveAttribute('data-status', 'dnd')
      await expect.element(sidebar.getByTestId('shell-user')).toHaveTextContent('Alex')
      // The status sits in the footer, below the nav — not inside it.
      const footer = sidebar.getByTestId('shell-user-footer').element()
      // One profile card: my status and my preferences open from the same place.
      const card = sidebar.getByTestId('home-settings-trigger').element()
      expect(footer.contains(card)).toBe(true)
      expect(card.contains(sidebar.getByTestId('shell-presence-label').element())).toBe(true)
    })

    it('on phones the menu button carries my status dot, and the drawer shows the status', async () => {
      renderShell('/m/website', { name: 'Alex', email: 'alex@k.test' }, null, dnd())
      await expect
        .element(page.getByTestId('shell-menu-presence'))
        .toHaveAttribute('data-status', 'dnd')
      await expect
        .element(page.getByTestId('shell-menu-toggle'))
        .toHaveAccessibleName('Open menu — your status: Do not disturb')
      await page.getByTestId('shell-menu-toggle').click({ force: true })
      await expect
        .element(page.getByTestId('shell-drawer').getByTestId('shell-presence-label'))
        .toHaveTextContent('Do not disturb')
    })

    it('with Messages off there is no status at all (off means off)', async () => {
      renderShell('/m/website', { name: 'Alex', email: 'alex@k.test' }, null, null)
      await expect.element(page.getByTestId('shell-presence-label')).not.toBeInTheDocument()
      await expect.element(page.getByTestId('shell-menu-presence')).not.toBeInTheDocument()
      await expect.element(page.getByTestId('shell-menu-toggle')).toHaveAccessibleName('Open menu')
      await expect.element(page.getByTestId('shell-user').first()).toHaveTextContent('Alex')
    })
  })

  describe('my preferences at the foot of the sidebar (wish 8ac386b0)', () => {
    it('fit inside the sidebar (a long name truncates) and the menu floats up, outside the frame, above the page', async () => {
      await page.viewport(1280, 800)
      try {
        renderShell('/m/website', {
          name: 'Alexandra Maximiliane Buckner-Wolkenstein von Hohenberg',
          email: 'a@k.test',
        })
        const sidebar = page.getByTestId('shell-sidebar')
        const footer = sidebar.getByTestId('shell-user-footer')
        const trigger = footer.getByTestId('home-settings-trigger')
        await expect.element(trigger).toBeVisible()
        expect(footer.getByTestId('shell-user').element().classList).toContain('truncate')
        for (const c of ['min-w-0', 'overflow-hidden'])
          expect(footer.element().classList).toContain(c)

        await trigger.click()
        const menu = page.getByTestId('home-settings-menu')
        await expect.element(menu).toBeVisible()
        // Portaled out of the shell, so no panel or clipping frame can cover it, and opened upward.
        expect(page.getByTestId('app-shell').element().contains(menu.element())).toBe(false)
        await expect.element(menu).toHaveAttribute('data-side', 'top')
        expect(menu.element().classList).toContain('z-50')
      } finally {
        await page.viewport(414, 896)
      }
    })
  })

  describe('one scroll container for the page (Contribute df2f73e7)', () => {
    const scrolls = (el: Element) => /(^|\s)overflow(-[xy])?-(auto|scroll)(\s|$)/.test(el.className)

    it('the frame is exactly the viewport and clips; only the content column scrolls', async () => {
      renderShell()
      await expect.element(page.getByText('Page body')).toBeInTheDocument()
      const shell = page.getByTestId('app-shell').element()
      // Fixed to the viewport and clipping — and positioned, so absolutely
      // placed descendants (sr-only labels, menus) are clipped by it instead
      // of stretching the document below the frame. `clip`, not `hidden`: focus or
      // an anchor could still scroll a hidden box sideways on a phone (owner, 2026-12-22).
      for (const c of ['relative', 'h-dvh', 'overflow-clip']) expect(shell.classList).toContain(c)
      const content = page.getByTestId('shell-content').element()
      for (const c of ['relative', 'min-h-0', 'flex-1', 'overflow-y-auto']) {
        expect(content.classList).toContain(c)
      }
      // Every flex parent between the frame and the content may shrink and clips.
      for (const id of ['shell-column', 'shell-panel']) {
        const el = page.getByTestId(id).element()
        for (const c of ['min-h-0', 'flex-1']) expect(el.classList).toContain(c)
        expect(scrolls(el)).toBe(false)
      }
      // Nothing else in the frame scrolls but the nav list itself.
      const scrollers = [shell, ...shell.querySelectorAll('*')].filter(scrolls)
      expect(
        scrollers.map((el) => el.getAttribute('data-testid') ?? el.tagName.toLowerCase()),
      ).toEqual(['shell-nav-scroll', 'shell-content'])
    })
  })

  describe('the sidebar toggle (Contribute ff714496)', () => {
    const toggle = () => page.getByTestId('shell-sidebar-toggle')
    const backslash = (mod: { metaKey?: boolean; ctrlKey?: boolean }) =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '\\', code: 'Backslash', bubbles: true, ...mod }),
      )

    const sidebar = () => page.getByTestId('shell-sidebar')

    it('collapses the desktop sidebar to an icon rail, expands it again and remembers the choice', async () => {
      renderShell()
      await expect.element(sidebar()).toHaveAttribute('data-collapsed', 'false')
      await expect.element(toggle()).toHaveAccessibleName('Collapse sidebar')
      await expect.element(toggle()).toHaveAttribute('aria-expanded', 'true')
      await toggle().click()
      await expect.element(sidebar()).toHaveAttribute('data-collapsed', 'true')
      await expect.element(toggle()).toHaveAccessibleName('Expand sidebar')
      await expect.element(toggle()).toHaveAttribute('aria-expanded', 'false')
      expect(localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('1')
      await expect.element(page.getByText('Page body')).toBeInTheDocument()
      await toggle().click()
      await expect.element(sidebar()).toHaveAttribute('data-collapsed', 'false')
      expect(localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('0')
    })

    it('opens collapsed when the viewer collapsed it before', async () => {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1')
      renderShell()
      await expect.element(toggle()).toHaveAccessibleName('Expand sidebar')
      await expect.element(sidebar()).toHaveAttribute('data-collapsed', 'true')
    })

    it('⌘\\ and Ctrl+\\ toggle it from anywhere', async () => {
      renderShell()
      await expect.element(sidebar()).toHaveAttribute('data-collapsed', 'false')
      backslash({ metaKey: true })
      await expect.element(sidebar()).toHaveAttribute('data-collapsed', 'true')
      backslash({ ctrlKey: true })
      await expect.element(sidebar()).toHaveAttribute('data-collapsed', 'false')
    })

    describe('the icon rail (wish 89aa9432)', () => {
      const desktop = async (fn: () => Promise<void>) => {
        await page.viewport(1280, 800)
        try {
          await fn()
        } finally {
          await page.viewport(414, 896)
        }
      }

      it('keeps every entry reachable by its name, marks the current one, and the links go where they did', async () =>
        desktop(async () => {
          localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1')
          renderShell('/m/website')
          const rail = sidebar()
          await expect.element(rail).toHaveAttribute('data-collapsed', 'true')
          expect(rail.element().classList).toContain('w-14')
          const website = rail.getByRole('link', { name: 'Website', exact: true })
          await expect.element(website).toBeVisible()
          await expect.element(website).toHaveAttribute('title', 'Website')
          await expect.element(website).toHaveAttribute('aria-current', 'page')
          await expect.element(website).toHaveAttribute('href', '/m/website')
          const email = rail.getByRole('link', { name: 'Email', exact: true })
          await expect.element(email).toBeVisible()
          await expect.element(email).not.toHaveAttribute('aria-current')
          // Projects and Calls are in the rail too, each an icon with its name (b3333130, 8961da08).
          for (const [name, href] of [
            ['Projects', '/m/memory'],
            ['Calls', '/calls'],
          ]) {
            const link = rail.getByRole('link', { name, exact: true })
            await expect.element(link).toBeVisible()
            await expect.element(link).toHaveAttribute('href', href)
            expect(link.element().querySelector('svg')).not.toBeNull()
          }
          await expect
            .element(rail.getByRole('link', { name: 'Kindred Digital Labs — Dashboard' }))
            .toHaveAttribute('href', '/')
          // The names are labels, not visible text: nothing spills out of the rail.
          await expect.element(rail.getByText('Website', { exact: true })).not.toBeInTheDocument()
        }))

      it('expands again from the rail itself', async () =>
        desktop(async () => {
          localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1')
          renderShell()
          await sidebar().getByTestId('shell-rail-expand').click()
          await expect.element(sidebar()).toHaveAttribute('data-collapsed', 'false')
          await expect.element(sidebar().getByTestId('shell-rail-expand')).not.toBeInTheDocument()
          expect(localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('0')
        }))

      it('shows me as the avatar only, and my preferences still open from it', async () =>
        desktop(async () => {
          localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1')
          renderShell()
          const footer = sidebar().getByTestId('shell-user-footer')
          await expect.element(footer.getByTestId('shell-user-initial')).toBeVisible()
          expect(
            footer.getByText('Alex', { exact: true }).element().closest('.sr-only'),
          ).not.toBeNull()
          await footer.getByRole('button', { name: /Your preferences/ }).click()
          await expect.element(page.getByTestId('home-settings-menu')).toBeVisible()
          await expect.element(page.getByTestId('sign-out')).toBeVisible()
        }))
    })

    it('the phone menu is untouched: collapsed or not, the drawer opens with the nav', async () => {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1')
      renderShell()
      await page.getByTestId('shell-menu-toggle').click({ force: true })
      await expect
        .element(page.getByTestId('shell-drawer').getByTestId('shell-nav-website'))
        .toBeInTheDocument()
    })
  })
})

describe('navigating keeps the assistant (board de821eda)', () => {
  const conversation = {
    sessionId: 's-1',
    turns: [{ role: 'assistant', content: 'Welcome back — your website next?' }],
    providerReady: true,
    isAdmin: false,
    approvalMode: null,
  }
  const panel = () => page.getByTestId('assistant-panel')

  beforeEach(() => {
    localStorage.removeItem(SIDEBAR_COLLAPSED_KEY)
    sessionStorage.removeItem(PANEL_SESSION_KEY)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/assistant/conversation') return Response.json(conversation)
        if (url === '/api/agent/runs') return Response.json({ runs: [] })
        throw new Error(`unexpected fetch ${url}`)
      }),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    sessionStorage.removeItem(PANEL_SESSION_KEY)
  })

  it('moving to another page keeps the same open panel and its conversation (client-side navigation)', async () => {
    const shell = renderShell('/m/website')
    await page.getByTestId('assistant-toggle').click()
    await expect.element(panel().getByText('Welcome back — your website next?')).toBeInTheDocument()
    const before = (await panel().elements())[0]
    await shell.rerender({ pathname: '/m/email' })
    await expect
      .element(page.getByTestId('shell-nav-email').first())
      .toHaveAttribute('aria-current', 'page')
    expect((await panel().elements())[0]).toBe(before)
    await expect.element(panel().getByText('Welcome back — your website next?')).toBeInTheDocument()
  })

  it('a full page load brings the panel back open on its tab, with the conversation', async () => {
    const first = renderShell('/m/website')
    await page.getByTestId('assistant-toggle').click()
    await page.getByTestId('assistant-tab-history').click()
    await expect
      .element(page.getByTestId('assistant-tab-history'))
      .toHaveAttribute('aria-selected', 'true')
    first.unmount()
    await expect.element(panel()).not.toBeInTheDocument()

    renderShell('/m/email')
    await expect.element(panel()).toBeInTheDocument()
    await expect
      .element(page.getByTestId('assistant-tab-history'))
      .toHaveAttribute('aria-selected', 'true')
    await page.getByTestId('assistant-tab-chat').click()
    await expect.element(panel().getByText('Welcome back — your website next?')).toBeInTheDocument()
  })

  it('a panel closed before the load stays closed', async () => {
    const first = renderShell('/m/website')
    await page.getByTestId('assistant-toggle').click()
    await expect.element(panel()).toBeInTheDocument()
    await page.getByTestId('assistant-close').click()
    await expect.element(panel()).not.toBeInTheDocument()
    first.unmount()

    renderShell('/m/email')
    await expect.element(page.getByText('Page body')).toBeInTheDocument()
    await expect.element(panel()).not.toBeInTheDocument()
  })

  it('a link in a reply to a page of the app opens in the same tab; another site in a new one', async () => {
    conversation.turns = [
      {
        role: 'assistant',
        content:
          'Open [the website module](/m/website) or [the docs](https://elsewhere.test/docs).',
      },
    ]
    renderShell('/m/email')
    await page.getByTestId('assistant-toggle').click()
    const inApp = panel().getByRole('link', { name: 'the website module' })
    await expect.element(inApp).toHaveAttribute('href', '/m/website')
    await expect.element(inApp).not.toHaveAttribute('target')
    await expect
      .element(panel().getByRole('link', { name: 'the docs' }))
      .toHaveAttribute('target', '_blank')
  })
})

describe('where everyone is working (plan/phase-multiplayer-presence.md)', () => {
  const at = (
    area: string | null,
    path: string | null,
    item: {
      kind: 'drive_file' | 'conversation' | 'drive_folder'
      id: string
      title: string
    } | null = null,
  ) => ({ area, path, item })
  const directory = {
    people: [
      { id: 'alex', name: 'Alex', email: 'alex@k.test', image: null, kind: 'human' },
      { id: 'anna', name: 'Anna Müller', email: 'anna@k.test', image: null, kind: 'human' },
      { id: 'ben', name: 'Ben Ode', email: 'ben@k.test', image: null, kind: 'human' },
    ],
    groups: [],
  }
  class Source {
    readyState = 1
    addEventListener() {}
    close() {}
  }

  async function feed(
    people: Array<{
      userId: string
      status?: 'online' | 'away'
      where: ReturnType<typeof at> | null
    }>,
  ) {
    const company = new CompanyPresence({
      me: 'alex',
      open: () => new Source(),
      win: () => new EventTarget(),
      fetch: async () => Response.json(directory),
      areaName: (id) =>
        nav.items.find((i) => i.id === id)?.name ?? (id === 'dashboard' ? 'Dashboard' : null),
    })
    company.connect()
    await new Promise((r) => setTimeout(r, 0))
    company.apply({
      replace: true,
      people: people.map((p) => ({
        status: 'online',
        doNotDisturb: false,
        lastSeenAt: null,
        shareWhere: true,
        ...p,
      })),
    })
    return company
  }

  function renderWith(
    company: CompanyPresence | null,
    pathname = '/m/website',
    where: WhereReport | null = { area: 'website', path: '/m/website', item: null },
  ) {
    return render(AppShell, {
      shell: {
        companyName: 'Kindred Digital Labs',
        companyLogo: null,
        capabilities,
        nav,
        assistant: false,
      },
      pathname,
      user: { name: 'Alex', email: 'alex@k.test' },
      presence: null,
      company,
      where,
      children,
    })
  }

  beforeEach(() => {
    localStorage.removeItem(SIDEBAR_COLLAPSED_KEY)
  })

  it('each sidebar entry shows the avatars of the people working there; hover says who and what they have open', async () => {
    const company = await feed([
      { userId: 'anna', where: at('email', null, null) },
      { userId: 'ben', status: 'away', where: at('email', '/m/email', null) },
    ])
    renderWith(company)
    const sidebar = page.getByTestId('shell-sidebar')
    const stack = sidebar.getByTestId('shell-nav-presence-email')
    await expect
      .element(stack)
      .toHaveAccessibleName('In Email: Anna Müller · Email, Ben Ode · Email (Away)')
    expect(stack.getByTestId('shell-nav-presence-email-avatar').all()).toHaveLength(2)
    await expect
      .element(stack.getByTestId('shell-nav-presence-email-dot'))
      .toHaveAttribute('data-status', 'away')
    await expect.element(sidebar.getByTestId('shell-nav-presence-website')).not.toBeInTheDocument()
    // The stack sits beside the link, never inside it (no button in a link).
    expect(sidebar.getByTestId('shell-nav-email').element().contains(stack.element())).toBe(false)
    await userEvent.hover(stack)
    await expect
      .element(page.getByTestId('shell-nav-presence-email-list'))
      .toHaveTextContent('Anna Müller')
  })

  it('the company badge carries the people on the dashboard', async () => {
    const company = await feed([{ userId: 'anna', where: at('dashboard', '/') }])
    renderWith(company)
    await expect
      .element(page.getByTestId('shell-sidebar').getByTestId('shell-nav-presence-dashboard'))
      .toHaveAccessibleName('On the dashboard: Anna Müller · Dashboard')
  })

  it('"Here with you" in the top bar: the people on my page or item; hidden when nobody is', async () => {
    const company = await feed([
      { userId: 'anna', where: at('website', '/m/website') },
      { userId: 'ben', where: at('email', '/m/email') },
    ])
    renderWith(company)
    const here = page.getByTestId('shell-topbar').getByTestId('shell-here-with-you')
    await expect.element(here).toHaveAccessibleName('Here with you: Anna Müller · Website')
    company.apply({
      replace: false,
      people: [
        {
          userId: 'anna',
          status: 'online',
          doNotDisturb: false,
          lastSeenAt: null,
          shareWhere: true,
          where: at('email', '/m/email'),
        },
      ],
    })
    await expect.element(page.getByTestId('shell-here-with-you')).not.toBeInTheDocument()
  })

  it('on the same file, the person is here with me', async () => {
    const company = await feed([
      {
        userId: 'anna',
        where: at('drive', '/drive/file/f1', {
          kind: 'drive_file',
          id: 'f1',
          title: 'Q4 plan.xlsx',
        }),
      },
    ])
    renderWith(company, '/drive/file/f1', {
      area: 'drive',
      path: '/drive/file/f1',
      item: { kind: 'drive_file', id: 'f1' },
    })
    await expect
      .element(page.getByTestId('shell-here-with-you'))
      .toHaveAccessibleName('Here with you: Anna Müller · Q4 plan.xlsx')
  })

  it('collapsed, the sidebar toggle says how many are at work', async () => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1')
    const company = await feed([
      { userId: 'anna', where: at('email', null) },
      { userId: 'ben', where: at('dashboard', '/') },
    ])
    renderWith(company)
    const toggle = page.getByTestId('shell-sidebar-toggle')
    await expect
      .element(toggle)
      .toHaveAccessibleName('Expand sidebar — 2 people at work in the app')
    await expect.element(toggle.getByTestId('shell-sidebar-presence')).toHaveTextContent('2')
  })

  it('the phone drawer shows the same avatars as the sidebar', async () => {
    const company = await feed([{ userId: 'anna', where: at('email', null) }])
    renderWith(company)
    await page.getByTestId('shell-menu-toggle').click({ force: true })
    await expect
      .element(page.getByTestId('shell-drawer').getByTestId('shell-nav-presence-email'))
      .toHaveAccessibleName('In Email: Anna Müller · Email')
  })

  it('a feed that fails is said in the top bar, never hidden', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const company = await feed([])
    company.close()
    const broken = new CompanyPresence({
      me: 'alex',
      open: () => new Source(),
      win: () => new EventTarget(),
      fetch: async () => Response.json({ error: 'messages store down' }, { status: 500 }),
      areaName: () => null,
    })
    broken.connect()
    await new Promise((r) => setTimeout(r, 0))
    renderWith(broken)
    await page.getByTestId('shell-presence-error').click()
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('The people list could not be loaded: messages store down')
    err.mockRestore()
  })

  it('with Messages off there is no presence anywhere (off means off)', async () => {
    renderWith(null)
    await expect.element(page.getByTestId('shell-company').first()).toBeInTheDocument()
    expect(page.getByTestId(/^shell-nav-presence-/).all()).toHaveLength(0)
    await expect.element(page.getByTestId('shell-here-with-you')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('shell-presence-error')).not.toBeInTheDocument()
  })
})
