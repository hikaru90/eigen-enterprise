import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import { AssistantController } from '$lib/components/assistant/assistant-controller.svelte'
import { greetingAt } from '$lib/dashboard/dashboard-reads.svelte'
import type { Inbox } from '$lib/dashboard/inbox'
import type { SectionPrefs } from '$lib/dashboard/sections'
import type { Dashboard } from '$lib/server/overview/dashboard'
import '../layout.css'
import Harness from './dashboard-test-harness.svelte'

// Module embeds' island entries are not loaded here.
vi.mock('$lib/module-host/island-public-env', () => ({ publicEnv: {} }))
vi.mock('$lib/module-host/island-host-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/module-host/island-host-api')>()),
  importIslandEntry: async () => ({ hydrate: () => ({ update: () => {}, destroy: () => {} }) }),
}))

/**
 * The dashboard with the Assistant on (unchanged) and switched off (round 5:
 * off means off — no way into an assistant that is not there).
 */

const capabilities = Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Capabilities
const noInbox: Inbox = { messages: null, coworkers: null, calls: null, today: null, email: null, drive: null, recap: null, security: null, failed: [] }

const dashboard: Dashboard = {
  backup: null,
  update: null,
  tasks: { assignedToMe: [], updates: [] },
  reminders: [],
  coworkerNotices: [],
  decisionQuestions: [],
  patterns: { digestId: null, createdAt: null, windowStart: null, windowEnd: null, items: [] },
  questionsForMe: [],
  moduleNotices: [],
  inbox: noInbox,
  sections: { hidden: [], order: [] },
  ready: { glance: null, lightning: null, patterns: null, greetings: [], at: { part: 'morning', day: '2026-12-21' } },
  overview: {
    modules: [
      {
        id: 'website',
        name: 'Website',
        description: 'Apps.',
        active: true,
        results: [],
        resultsTitle: 'Apps',
        counts: [],
        note: null,
        unavailable: false,
      },
      {
        id: 'drive',
        name: 'Drive',
        description: 'Files.',
        active: false,
        results: [],
        resultsTitle: 'Files',
        counts: [],
        note: null,
        unavailable: false,
      },
    ],
    actions: [],
    approvals: [{ id: 'a1', text: 'Publish the Home page' }],
  },
}

const controller = () =>
  new AssistantController({
    fetch: async () => new Response('{}', { status: 500 }),
    speak: () => {},
    cancelSpeak: () => {},
    storage: () => localStorage,
    sessionStorage: () => sessionStorage,
    viewportWidth: () => 1280,
  })

function renderDashboard(
  assistant: AssistantController | null,
  opts: { sections?: SectionPrefs; saveSections?: (prefs: SectionPrefs) => Promise<void>; inbox?: Partial<Inbox>; memoryOn?: boolean } = {},
  notices: {
    mailMissing?: boolean
    tasks?: Dashboard['tasks']
    reminders?: Dashboard['reminders']
    coworkerNotices?: Dashboard['coworkerNotices']
    decisionQuestions?: Dashboard['decisionQuestions']
    update?: Dashboard['update']
    moduleNotices?: Dashboard['moduleNotices']
    questionsForMe?: Dashboard['questionsForMe']
  } = {},
) {
  return render(Harness, {
    assistant,
    saveSections: opts.saveSections ?? (async () => {}),
    dashboard: {
      ...dashboard,
      inbox: { ...noInbox, ...opts.inbox },
      sections: opts.sections ?? { hidden: [], order: [] },
      ...(opts.memoryOn
        ? { overview: { ...dashboard.overview, modules: [...dashboard.overview.modules, { ...dashboard.overview.modules[0], id: 'memory', name: 'Memory' }] } }
        : {}),
      ...(notices.tasks ? { tasks: notices.tasks } : {}),
      ...(notices.reminders ? { reminders: notices.reminders } : {}),
      ...(notices.coworkerNotices ? { coworkerNotices: notices.coworkerNotices } : {}),
      ...(notices.decisionQuestions ? { decisionQuestions: notices.decisionQuestions } : {}),
      ...(notices.update ? { update: notices.update } : {}),
      ...(notices.moduleNotices ? { moduleNotices: notices.moduleNotices } : {}),
      ...(notices.questionsForMe ? { questionsForMe: notices.questionsForMe } : {}),
    },
    greetingName: 'Alex',
    companyName: 'Kindred',
    capabilities,
    providerMissing: false,
    mailMissing: notices.mailMissing ?? false,
  })
}


/**
 * Colour classes that ignore the theme (component specs run without Tailwind, so the classes are the
 * contract): hex or rgb() literals, white/black/ink, and the fixed white stage. The coral count chip is
 * the one accent: coral with white text in both themes.
 */
const FIXED_COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|\b(?:bg|text|ring|border|from|to|via)-(?:white|black|ink)\b|-black\/|stage-white/i
function fixedColourClasses(root: Element): string[] {
  return [root, ...root.querySelectorAll('*')]
    .filter((el) => !(el.getAttribute('data-testid') ?? '').endsWith('-count'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/).filter((c) => FIXED_COLOUR.test(c)).map((c) => `${el.tagName.toLowerCase()} ${c}`))
}

describe('dashboard.svelte', () => {
  afterEach(() => document.documentElement.classList.remove('dark'))

  it('without company email: an item in Needs you says sign-in codes depend on it and links to the email setup', async () => {
    renderDashboard(controller(), {}, { mailMissing: true })
    // Owner 2026-12-20: set-up steps are Needs-you items, not banners over the dashboard.
    expect(page.getByTestId('dashboard-mail-notice').element().closest('[data-section-id]')?.getAttribute('data-section-id')).toBe('needs_you')
    await expect.element(page.getByTestId('dashboard-mail-notice')).toHaveTextContent(/Set up company email/)
    await expect.element(page.getByTestId('dashboard-mail-notice')).toHaveTextContent(/sign-in codes/)
    await expect.element(page.getByTestId('dashboard-mail-setup')).toHaveAttribute('href', '/m/email/setup')
  })

  it('a rolled-back update is in Needs you for the owner, with a way to Settings → Updates', async () => {
    renderDashboard(controller(), {}, {
      update: { kind: 'rolled-back', text: 'The update to 0.5.41 was rolled back: the job queue stalled', href: '/settings/updates' },
    })
    const notice = page.getByTestId('overview-update-notice')
    await expect.element(notice).toHaveTextContent('The update to 0.5.41 was rolled back: the job queue stalled')
    await expect.element(notice).toHaveAttribute('data-kind', 'rolled-back')
    await expect.element(page.getByRole('link', { name: 'Open updates' })).toHaveAttribute('href', '/settings/updates')
  })

  it('with company email set up: no email notice', async () => {
    renderDashboard(controller())
    await expect.element(page.getByTestId('dashboard-mail-notice')).not.toBeInTheDocument()
  })

  it('has no light / dark switch of its own: the theme lives in the profile menu and Settings (owner 2026-12-20)', async () => {
    renderDashboard(controller())
    await expect.element(page.getByTestId('dashboard-customize')).toBeInTheDocument()
    expect(document.querySelector('[data-testid^="dashboard-theme-switch"]')).toBeNull()
  })

  it('every section has Open (top right, beside its width menu) and no hairline down its left edge', async () => {
    renderDashboard(controller(), { memoryOn: true })
    await expect.element(page.getByTestId('dashboard-section-brain')).toBeInTheDocument()
    for (const section of document.querySelectorAll('[data-testid="dashboard-sections"] > section')) {
      const id = section.getAttribute('data-section-id')
      expect(section.querySelector(`[data-testid="dashboard-open-${id}"]`), `${id} has Open`).not.toBeNull()
      expect(section.querySelector('.hairline'), `${id} has no hairline`).toBeNull()
    }
    await expect.element(page.getByTestId('dashboard-open-brain')).toHaveAttribute('href', '/m/memory/projects')
    await expect.element(page.getByTestId('dashboard-section-brain')).toHaveAccessibleName('Projects')
  })

  it('nothing waiting: one quiet line, no figure and no filled mark (owner 2026-12-20)', async () => {
    render(Harness, {
      assistant: controller(),
      saveSections: async () => {},
      dashboard: { ...dashboard, overview: { ...dashboard.overview, approvals: [] }, inbox: noInbox, sections: { hidden: [], order: [] } },
      greetingName: 'Alex',
      companyName: 'Kindred',
      capabilities,
      providerMissing: false,
      mailMissing: false,
    })
    await expect.element(page.getByTestId('dashboard-needs-you-empty')).toHaveTextContent('Nothing waiting on you.')
    const section = page.getByTestId('dashboard-section-needs_you').element()
    expect(section.querySelector('[data-testid="dashboard-section-needs_you-count"]')).toBeNull()
    expect(page.getByTestId('dashboard-needs-you-empty').element().children).toHaveLength(0)
  })

  it('with the Assistant on: the approval Review opens the panel', async () => {
    renderDashboard(controller())
    await expect.element(page.getByTestId('overview-approval-review')).toBeInTheDocument()
  })

  it('with the Assistant switched off: no Review into the panel — the approvals stay, with where to switch it on', async () => {
    renderDashboard(null)
    await expect.element(page.getByTestId('dashboard')).toBeInTheDocument()
    await expect.element(page.getByTestId('overview-approval-review')).not.toBeInTheDocument()
    await expect.element(page.getByText('Publish the Home page')).toBeInTheDocument()
    await expect
      .element(page.getByTestId('overview-approvals-assistant-off'))
      .toHaveTextContent('Your company brain is switched off')
  })

  // Wish 57d4249f: no demo tiles, no module cards with on/off switches (Settings → Modules, admins only).
  it('holds no demo tiles and no module switches: no ask tile, no apps tile, no module cards', async () => {
    renderDashboard(controller(), { inbox: { messages: { unread: 0, conversations: [] } } })
    await expect.element(page.getByTestId('dashboard-section-messages')).toBeInTheDocument()
    for (const gone of ['dashboard-ask', 'overview-site-tile', 'dashboard-activity', 'dashboard-quick-links', 'overview-modules-hint']) {
      await expect.element(page.getByTestId(gone)).not.toBeInTheDocument()
    }
    expect(page.getByRole('switch').elements()).toHaveLength(0)
  })

  it('a section shows only while its module is on; each says plainly when there is nothing new', async () => {
    renderDashboard(controller(), {
      inbox: {
        messages: { unread: 0, conversations: [] },
        coworkers: { work: [] },
        calls: { upcoming: [], recaps: [] },
        email: { unread: 0, newest: [] },
        drive: { added: 0, newest: [] },
        today: { date: '2026-12-03', events: [] },
      },
    })
    await expect.element(page.getByTestId('dashboard-messages-empty')).toHaveTextContent('No new messages')
    await expect.element(page.getByTestId('dashboard-coworkers-empty')).toBeInTheDocument()
    await expect.element(page.getByTestId('dashboard-calls-empty')).toBeInTheDocument()
    await expect.element(page.getByTestId('dashboard-email-empty')).toHaveTextContent('No new mail')
    await expect.element(page.getByTestId('dashboard-drive-empty')).toBeInTheDocument()
    // Today with nothing on: no section at all. Memory off: no brain section.
    await expect.element(page.getByTestId('dashboard-section-today')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('dashboard-section-brain')).not.toBeInTheDocument()
  })

  it('switched-off modules have no section', async () => {
    renderDashboard(controller())
    for (const id of ['messages', 'coworkers', 'calls', 'today', 'email', 'drive']) {
      await expect.element(page.getByTestId(`dashboard-section-${id}`)).not.toBeInTheDocument()
    }
    await expect.element(page.getByTestId('dashboard-section-needs_you')).toBeInTheDocument()
  })

  it('lists what I missed, each linked: unread messages, co-workers’ work, calls, today, mail and files', async () => {
    renderDashboard(controller(), {
      inbox: {
        messages: { unread: 3, conversations: [{ conversationId: 'c1', title: 'general', unread: 3, author: 'Ben', text: 'hi', at: '2026-12-03T08:00:00.000Z', href: '/messages?c=c1' }] },
        coworkers: { work: [{ runId: 'r1', coworkerId: 'w1', coworkerName: 'Rita', trigger: 'rhythm', status: 'done', at: '2026-12-02T10:00:00.000Z', href: '/messages?c=a&t=b' }] },
        calls: {
          upcoming: [{ callId: 'k1', title: 'Standup', state: 'active', at: '2026-12-03T09:00:00.000Z', href: '/calls/k1' }],
          recaps: [
            {
              callId: 'k2',
              title: 'Review',
              recap: 'What happened: a long recap of everything that was said.',
              startedAt: '2026-12-02T09:00:00.000Z',
              at: '2026-12-02T10:00:00.000Z',
              people: [
                { name: 'Ann', guest: false },
                { name: 'Ben', guest: false },
                { name: 'kim@acme.io', guest: true },
                { name: 'Dora', guest: false },
                { name: 'Eli', guest: false },
              ],
              topic: 'The launch plan and its date.',
              href: '/calls/k2',
            },
          ],
        },
        today: { date: '2026-12-03', events: [{ key: 'e1', title: 'Lunch', at: '2026-12-03T12:00:00.000Z', end: '2026-12-03T13:00:00.000Z', allDay: false, ownerName: 'Me', href: '/m/calendar?date=2026-12-03' }] },
        email: { unread: 2, newest: [{ messageId: 'm1', from: 'a@x.io', subject: 'Offer', at: '2026-12-03T07:00:00.000Z', href: '/m/email/inbox?box=b1&m=m1' }] },
        drive: { added: 1, newest: [{ fileId: 'f1', name: 'Plan.md', at: '2026-12-02T10:00:00.000Z', href: '/drive/file/f1' }] },
      },
    })
    await expect.element(page.getByTestId('dashboard-message')).toHaveAttribute('href', '/messages?c=c1')
    await expect.element(page.getByTestId('dashboard-message')).toHaveTextContent('Ben: hi')
    await expect.element(page.getByTestId('dashboard-section-messages-count')).toHaveTextContent('3')
    await expect.element(page.getByTestId('dashboard-coworker-work')).toHaveAttribute('href', '/messages?c=a&t=b')
    await expect.element(page.getByTestId('dashboard-call')).toHaveTextContent('Live now')
    // A call with a recap (owner 2026-12-21): who was in it, when, and one line on what it was about — never the recap.
    await expect.element(page.getByTestId('dashboard-call-recap')).toHaveAttribute('href', '/calls/k2')
    await expect.element(page.getByTestId('dashboard-call-recap-meta')).toHaveTextContent(/Ann, Ben, kim@acme\.io \(guest\) \+2 more/)
    await expect.element(page.getByTestId('dashboard-call-recap-meta')).toHaveTextContent(/Dec/)
    await expect.element(page.getByTestId('dashboard-call-recap-topic')).toHaveTextContent('The launch plan and its date.')
    // The whole sentence, however narrow the tile (wish d9ff6153): never cut off.
    expect(page.getByTestId('dashboard-call-recap-topic').element().className).not.toMatch(/\btruncate\b/)
    await expect.element(page.getByTestId('dashboard-call-recap')).not.toHaveTextContent(/a long recap/)
    await expect.element(page.getByTestId('dashboard-today-event')).toHaveTextContent('Lunch')
    await expect.element(page.getByTestId('dashboard-mail')).toHaveAttribute('href', '/m/email/inbox?box=b1&m=m1')
    await expect.element(page.getByTestId('dashboard-email-unread')).toHaveTextContent('2 new')
    await expect.element(page.getByTestId('dashboard-drive-file')).toHaveAttribute('href', '/drive/file/f1')
  })

  it('a recap kept before topic lines shows who and when, and no empty line', async () => {
    renderDashboard(controller(), {
      inbox: {
        calls: {
          upcoming: [],
          recaps: [{ callId: 'k2', title: 'Review', recap: 'Old recap.', startedAt: '2026-12-02T09:00:00.000Z', at: '2026-12-02T10:00:00.000Z', people: [{ name: 'Ann', guest: false }], topic: null, href: '/calls/k2' }],
        },
      },
    })
    await expect.element(page.getByTestId('dashboard-call-recap-meta')).toHaveTextContent(/Ann/)
    await expect.element(page.getByTestId('dashboard-call-recap-topic')).not.toBeInTheDocument()
  })

  it('never leaves a column empty: the shown sections fill every row of the 12-track grid (owner 2026-12-21)', async () => {
    // Projects full; Needs you half + Calls quarter would leave a quarter empty: they stretch 2 : 1.
    renderDashboard(controller(), { memoryOn: true, inbox: { calls: { upcoming: [], recaps: [] } } })
    await expect.element(page.getByTestId('dashboard-section-calls')).toBeInTheDocument()
    const grid = page.getByTestId('dashboard-sections').element()
    expect(grid.className).toMatch(/@2xl:grid-cols-12/)
    expect(grid.className).not.toMatch(/grid-cols-4\b/)
    const spans = (id: string) => {
      const el = page.getByTestId(`dashboard-section-${id}`).element() as HTMLElement
      return [el.getAttribute('data-span-2'), el.getAttribute('data-span-4'), el.style.getPropertyValue('--span-4')]
    }
    expect(spans('brain')).toEqual(['12', '12', '12'])
    expect(spans('needs_you')).toEqual(['12', '8', '8'])
    expect(spans('calls')).toEqual(['12', '4', '4'])
  })

  it('what is already written comes with the page: greeting, question, projects and patterns show at once, nothing is read (wish d9ff6153)', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const at = greetingAt(new Date())
    render(Harness, {
      assistant: null,
      saveSections: async () => {},
      dashboard: {
        ...dashboard,
        overview: { ...dashboard.overview, modules: [{ ...dashboard.overview.modules[0], id: 'memory', name: 'Memory' }] },
        ready: {
          glance: { projects: [] },
          lightning: { state: 'card', remaining: 0, card: { id: 'c1', kind: 'do', text: 'Send the form.', why: 'Due today.', suggestedStep: null, answers: ['done', 'not_now'], task: null, project: null } },
          patterns: { status: 'empty', day: at.day, windowDays: 21 },
          greetings: [{ ...at, line: 'The beta starts on Tuesday.', writtenAt: '2026-12-21T08:00:00.000Z' }],
          at,
        },
      },
      greetingName: 'Alex',
      companyName: 'Kindred',
      capabilities,
      providerMissing: false,
      mailMissing: false,
      brainLive: true,
      greetingLive: true,
    })
    // Synchronously, right after mount: no loading line was ever there.
    expect(document.querySelector('[data-testid$="-loading"]')).toBeNull()
    await expect.element(page.getByText('The beta starts on Tuesday.')).toBeInTheDocument()
    await expect.element(page.getByTestId('lightning-text')).toHaveTextContent('Send the form.')
    await expect.element(page.getByTestId('dashboard-glance-figures')).toBeInTheDocument()
    await expect.element(page.getByTestId('brain-patterns-empty')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('one font: no mono figures anywhere on the board (owner 2026-12-21)', async () => {
    renderDashboard(controller(), { memoryOn: true, inbox: { messages: { unread: 3, conversations: [] } } })
    await expect.element(page.getByTestId('dashboard-section-messages-count')).toBeInTheDocument()
    expect(page.getByTestId('dashboard-sections').element().querySelector('.font-display')).toBeNull()
  })

  it('the Projects section (formerly Company brain) shows while Memory is on, with no captured thoughts', async () => {
    renderDashboard(controller(), { memoryOn: true })
    await expect.element(page.getByTestId('dashboard-section-brain')).toBeInTheDocument()
    // Stream M's slot renders nothing without data.
    // The lightning question and brain patterns load only live (off in this harness).
    expect(document.querySelector('[data-testid="lightning-card"]')).toBeNull()
  })


  it('Projects (the brain section) comes first, even above Needs you (owner wish)', async () => {
    renderDashboard(controller(), { memoryOn: true })
    await expect.element(page.getByTestId('dashboard-section-brain')).toBeInTheDocument()
    const ids = [...document.querySelectorAll('[data-testid="dashboard-sections"] > section')].map((el) => el.getAttribute('data-testid'))
    expect(ids.slice(0, 2)).toEqual(['dashboard-section-brain', 'dashboard-section-needs_you'])
  })

  const busy = {
    messages: { unread: 1, conversations: [{ conversationId: 'c1', title: 'Ops', unread: 1, preview: 'Ship it', at: '2026-12-01T10:00:00Z', href: '/messages/c1' }] },
    recap: { enabled: true, nextAt: '2026-12-05T07:00:00Z', latest: { text: 'Yesterday: two calls.', at: '2026-12-04T07:00:00Z' } },
  } as unknown as Partial<Inbox>

  it('every dashboard colour follows the theme: card stages, token text, no white/black/hex (wish: dark mode was black on black on white)', async () => {
    document.documentElement.classList.add('dark')
    renderDashboard(
      controller(),
      { memoryOn: true, inbox: busy },
      { mailMissing: true, questionsForMe: [{ id: 'q1', text: 'Which logo?', author: { name: 'Sam' }, createdAt: '2026-12-01T10:00:00Z' }] as unknown as Dashboard['questionsForMe'] },
    )
    await expect.element(page.getByTestId('dashboard-recap-text')).toBeInTheDocument()
    await expect.element(page.getByTestId('dashboard-company-glance')).toBeInTheDocument()
    const board = page.getByTestId('dashboard-sections').element().parentElement!
    expect(fixedColourClasses(board)).toEqual([])
    // The Tiles look (docs/design-system.md › Tiles): every section is a tile, its surface and text the
    // --tiles-* tokens (no colour of its own), so the theme decides both.
    const probe = document.createElement('div')
    probe.style.backgroundColor = 'var(--tiles-surface)'
    probe.style.color = 'var(--tiles-ink)'
    document.body.append(probe)
    const tokens = getComputedStyle(probe)
    const sections = board.querySelectorAll('[data-testid^="dashboard-section-"]:not([data-testid$="-count"])')
    expect(sections.length).toBeGreaterThan(0)
    for (const section of sections) {
      expect(section.className).toMatch(/\btile\b/)
      const own = getComputedStyle(section)
      expect(own.backgroundColor).toBe(tokens.backgroundColor)
      expect(own.color).toBe(tokens.color)
    }
    probe.remove()
    // The theme itself turns dark (Ocean dark): the tile tokens are a slate card with light text.
    const root = getComputedStyle(document.documentElement)
    expect(root.getPropertyValue('--tiles-surface').trim()).toBe('#242f3b')
    expect(root.getPropertyValue('--tiles-ink').trim()).toBe('#e1e5ea')
  })

  it('Customize hides and reorders sections; each change is saved as the whole choice', async () => {
    const save = vi.fn(async (_prefs: SectionPrefs) => {})
    renderDashboard(controller(), { saveSections: save, sections: { hidden: ['email'], order: [] }, inbox: { messages: { unread: 0, conversations: [] }, email: { unread: 0, newest: [] } } })
    await expect.element(page.getByTestId('dashboard-section-email')).not.toBeInTheDocument()
    await page.getByTestId('dashboard-customize').click()
    await page.getByRole('button', { name: 'Hide Messages' }).click()
    await expect.element(page.getByTestId('dashboard-section-messages')).not.toBeInTheDocument()
    expect(save).toHaveBeenLastCalledWith({ hidden: ['email', 'messages'], order: [] })
    await page.getByRole('button', { name: 'Show Email' }).click()
    await expect.element(page.getByTestId('dashboard-section-email')).toBeInTheDocument()
    await page.getByRole('button', { name: 'Move Email up' }).click()
    expect(save.mock.lastCall?.[0].order.indexOf('email')).toBeLessThan(save.mock.lastCall?.[0].order.indexOf('messages') ?? -1)
  })

  it('every section has a width (wish 2508e9b0): brain full by default; the menu next to the handle saves full / half / quarter, keeping order and hidden', async () => {
    const save = vi.fn(async (_prefs: SectionPrefs) => {})
    renderDashboard(controller(), { saveSections: save, memoryOn: true, sections: { hidden: ['email'], order: ['messages'] }, inbox: { messages: { unread: 0, conversations: [] } } })
    await expect.element(page.getByTestId('dashboard-section-brain')).toHaveAttribute('data-width', 'full')
    await expect.element(page.getByTestId('dashboard-section-messages')).toHaveAttribute('data-width', 'half')
    await page.getByTestId('dashboard-width-messages').click()
    await expect.element(page.getByRole('menuitemradio', { name: 'Half width' })).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('menuitemradio', { name: 'Quarter width' }).click()
    await expect.element(page.getByTestId('dashboard-section-messages')).toHaveAttribute('data-width', 'quarter')
    await expect.element(page.getByTestId('dashboard-width-menu-messages')).not.toBeInTheDocument()
    expect(save).toHaveBeenLastCalledWith({ hidden: ['email'], order: ['messages'], widths: { messages: 'quarter' } })
  })

  it('the drag handle (wish cf0d7b5d) also moves a section with the arrow keys, saved as the whole choice', async () => {
    const save = vi.fn(async (_prefs: SectionPrefs) => {})
    renderDashboard(controller(), { saveSections: save, sections: { hidden: [], order: [], widths: { drive: 'quarter' } }, inbox: { messages: { unread: 0, conversations: [] } } })
    const handle = page.getByRole('button', { name: 'Move Messages: drag' })
    await handle.click()
    ;(handle.element() as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    await expect.poll(() => save.mock.calls.length).toBe(1)
    const saved = save.mock.lastCall![0]
    expect(saved.order.indexOf('messages')).toBeLessThan(saved.order.indexOf('needs_you'))
    expect(saved.widths).toEqual({ drive: 'quarter' })
    const ids = Array.from(document.querySelectorAll('[data-section-id]')).map((el) => el.getAttribute('data-section-id'))
    expect(ids.indexOf('messages')).toBeLessThan(ids.indexOf('needs_you'))
  })

  it('Needs you is on the board once, with the count in its heading', async () => {
    renderDashboard(controller())
    expect(page.getByRole('heading', { name: /^Needs you/ }).elements()).toHaveLength(1)
    await expect.element(page.getByTestId('dashboard-section-needs_you-count')).toHaveTextContent('1')
  })

  it('a change that could not be saved is undone and says so', async () => {
    renderDashboard(controller(), { saveSections: async () => Promise.reject(new Error('offline')), inbox: { messages: { unread: 0, conversations: [] } } })
    await page.getByTestId('dashboard-customize').click()
    await page.getByRole('button', { name: 'Hide Messages' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('offline')
    await expect.element(page.getByTestId('dashboard-section-messages')).toBeInTheDocument()
  })

  it('Needs you holds a task assigned to this person (who, due day, context; Open and Done) and news on one they assigned (Got it)', async () => {
    const task = {
      id: 't1',
      title: 'Send the Q4 deck',
      context: 'Before the call.',
      dueOn: '2026-11-21',
      status: 'open' as const,
      createdVia: 'assistant' as const,
      createdAt: '2026-11-19T09:00:00.000Z',
      completedAt: null,
      assigner: { id: 'ony', name: 'Ony' },
      assignee: { id: 'u1', name: 'Alex' },
      role: 'assignee' as const,
      update: { kind: 'assigned' as const, at: '2026-11-19T09:00:00.000Z' },
      comments: [],
    }
    const update = {
      ...task,
      id: 't2',
      title: 'Book the venue',
      status: 'done' as const,
      dueOn: null,
      assigner: { id: 'u1', name: 'Alex' },
      assignee: { id: 'sam', name: 'Sam' },
      role: 'assigner' as const,
      update: { kind: 'completed' as const, at: '2026-11-19T11:00:00.000Z' },
    }
    renderDashboard(controller(), {}, { tasks: { assignedToMe: [task], updates: [update] } })
    await expect
      .element(page.getByTestId('dashboard-task-assigned'))
      .toHaveTextContent(/Send the Q4 deck.*From Ony · via the assistant · due 21 Nov 2026 · Before the call\./)
    await expect.element(page.getByTestId('dashboard-task-done')).toBeInTheDocument()
    await expect.element(page.getByTestId('dashboard-task-update')).toHaveTextContent(/Sam completed 'Book the venue'.*To Sam/)
    await expect.element(page.getByTestId('dashboard-task-seen')).toBeInTheDocument()
    // Round 3 (owner 2026-12-20): the row's title is the link — no separate Open pill.
    await expect.element(page.getByTestId('dashboard-task-assigned').getByTestId('dashboard-task-open')).toHaveAttribute('href', '/m/memory/projects#assigned-t1')
    // 1 approval + 2 tasks waiting.
    await expect.element(page.getByText('3 waiting on you')).toBeInTheDocument()
  })

  it('Needs you holds a due reminder as one row — the oldest open occurrence and the count — with Done, all done and Snooze', async () => {
    const reminder = {
      id: 'r1',
      title: 'LinkedIn posts',
      note: 'Prepare, check or send',
      weekdays: ['MO' as const, 'TH' as const],
      time: '09:00',
      timeZone: 'Europe/Berlin',
      status: 'active' as const,
      createdVia: 'assistant' as const,
      createdAt: '2026-11-21T12:00:00.000Z',
      nextAt: '2026-11-30T08:00:00.000Z',
      due: { oldestAt: '2026-11-23T08:00:00.000Z', latestAt: '2026-11-26T08:00:00.000Z', count: 2 },
      snoozedUntil: null,
    }
    renderDashboard(controller(), {}, { reminders: [reminder] })
    const row = page.getByTestId('dashboard-reminder')
    await expect.element(row).toHaveTextContent(/LinkedIn posts.*Due since Mon 23 Nov, 09:00 · 2 open · Prepare, check or send/)
    await expect.element(row.getByTestId('dashboard-reminder-done')).toHaveTextContent('Done')
    await expect.element(row.getByTestId('dashboard-reminder-done-all')).toHaveTextContent('All 2 done')
    await expect.element(row.getByTestId('dashboard-reminder-snooze')).toBeInTheDocument()
    await expect.element(row.getByTestId('dashboard-reminder-open')).toHaveAttribute('href', '/m/memory/reminders#reminder-r1')
    // 1 approval + 1 reminder waiting (one item however many occurrences are open).
    await expect.element(page.getByText('2 waiting on you')).toBeInTheDocument()
  })

  it("Needs you holds an AI co-worker's finished rhythm with Open (the post) and Got it (coworkers.notice_seen) — C6", async () => {
    const run = {
      id: 'run-1',
      triggerKind: 'rhythm' as const,
      status: 'stopped' as const,
      stopReason: 'not_member' as const,
      costUsd: 0,
      requestedByUserId: 'u1',
      conversationId: null,
      threadRootId: null,
      triggerMessageId: null,
      threadUrl: null,
      taskId: null,
      taskUrl: null,
      rhythmId: 'r1',
      hidden: false,
      triggeredAt: '2026-11-23T08:00:00.000Z',
      startedAt: '2026-11-23T08:00:01.000Z',
      endedAt: '2026-11-23T08:00:01.000Z',
      error: 'not a member',
    }
    renderDashboard(controller(), {}, { coworkerNotices: [{ run, coworker: { id: 'cw1', name: 'Mara' }, at: '2026-11-23T08:00:01.000Z', href: '/settings/org/cw1' }] })
    const row = page.getByTestId('dashboard-coworker-notice')
    await expect.element(row).toHaveTextContent(/Mara: Rhythm · Stopped: no longer a member of the conversation/)
    await expect.element(row.getByTestId('dashboard-coworker-notice-open')).toHaveAttribute('href', '/settings/org/cw1')
    await expect.element(row.getByTestId('dashboard-coworker-notice-seen')).toHaveTextContent('Got it')
    // 1 approval + 1 co-worker result waiting.
    await expect.element(page.getByText('2 waiting on you')).toBeInTheDocument()
  })

  it('shows the team questions asked of me as their own card, answerable there, and counts them as waiting — wish f3fc516e', async () => {
    renderDashboard(controller(), {}, {
      questionsForMe: [
        {
          id: 'tq-1',
          text: 'Who has the van key?',
          tags: [],
          audience: { kind: 'company', groups: [], people: [] },
          status: 'open',
          createdVia: 'person',
          createdAt: '2026-11-25T09:00:00.000Z',
          closedAt: null,
          author: { id: 'ony', name: 'Ony' },
          answers: [],
          mine: false,
          answeredByMe: false,
          forMe: true,
        },
      ],
    })
    const card = page.getByTestId('dashboard-questions')
    await expect.element(card).toHaveTextContent(/Who has the van key\?/)
    await expect.element(card.getByTestId('dashboard-question-answer')).toHaveAttribute('action', '/m/memory/questions?/answer')
  })

  it('Needs you holds a decision question Clef was unsure about: the question, its kind, and one button per choice posting decisions.answer — CB2', async () => {
    renderDashboard(controller(), {}, {
      decisionQuestions: [
        {
          id: 'q-1',
          kind: 'drive.share_file',
          title: 'Share it?',
          question: 'This looks shareable — share “Q4 plan”?',
          choices: [
            { choice: 'share', label: 'Share it' },
            { choice: 'keep', label: 'Keep it private' },
          ],
          askedAt: '2026-11-23T08:00:00.000Z',
        },
      ],
    })
    const row = page.getByTestId('dashboard-decision-question')
    await expect.element(row).toHaveAttribute('data-kind', 'drive.share_file')
    await expect.element(row).toHaveTextContent(/This looks shareable — share “Q4 plan”\?/)
    await expect.element(row).toHaveTextContent(/Share it\?/)
    const answers = row.getByTestId('dashboard-decision-answer')
    await expect.element(answers.nth(0)).toHaveTextContent('Share it')
    await expect.element(answers.nth(0)).toHaveAttribute('value', 'share')
    await expect.element(answers.nth(1)).toHaveTextContent('Keep it private')
    await expect.element(answers.nth(1)).toHaveAttribute('value', 'keep')
    const form = row.element().querySelector('form')!
    expect(form.getAttribute('action')).toBe('/?/decisionAnswer')
    expect(form.querySelector<HTMLInputElement>('input[name=decision_id]')!.value).toBe('q-1')
    // 1 approval + 1 question waiting.
    await expect.element(page.getByText('2 waiting on you')).toBeInTheDocument()
  })

  it('Needs you holds a switched-off company module with its sentence, and the owner\'s sharing OK posting modules.accept_sharing — U2', async () => {
    renderDashboard(controller(), {}, {
      moduleNotices: [
        {
          kind: 'module_failed',
          moduleId: 'invoices',
          name: 'Invoices',
          sentence: 'Invoices is switched off because it stopped answering. Its data is kept.',
          since: '2026-11-24T10:00:00.000Z',
        },
        { kind: 'module_sharing', sentence: 'Modules you build here are open source (Apache-2.0) and shared with eigenEnterprise.' },
      ],
    })
    const rows = page.getByTestId('dashboard-module-notice')
    await expect.element(rows.nth(0)).toHaveTextContent(/Invoices is switched off because it stopped answering\. Its data is kept\./)
    await expect.element(rows.nth(0).getByTestId('dashboard-module-open')).toHaveAttribute('href', '/settings/modules#plugin-x-invoices')
    await expect.element(rows.nth(1)).toHaveAttribute('data-kind', 'module_sharing')
    const form = rows.nth(1).element().querySelector('form')!
    expect(form.getAttribute('action')).toBe('/settings/modules?/acceptSharing')
    // 1 approval + 2 module notices waiting.
    await expect.element(page.getByText('3 waiting on you')).toBeInTheDocument()
  })

  // Wish b62eee0d: the daily recap is a dashboard section (no sidebar entry), with Make it now and its settings.
  it('the Recap section shows my latest recap with its time at the end, Refresh top right and Open to its settings', async () => {
    renderDashboard(controller(), {
      inbox: {
        recap: {
          enabled: true,
          timeZone: 'Europe/Berlin',
          latest: { day: '2026-12-03', text: 'You have 1 unread message in #general.', at: '2026-12-03T07:00:00.000Z' },
          nextAt: '2026-12-04T07:00:00.000Z',
        },
      },
    })
    const section = page.getByTestId('dashboard-section-recap')
    await expect.element(section).toHaveAccessibleName('Recap')
    await expect.element(page.getByTestId('dashboard-recap-text')).toHaveTextContent('You have 1 unread message in #general.')
    // Owner 2026-12-20: no separate lines for when it was written or when the next one comes.
    expect(document.querySelector('[data-testid="dashboard-recap-next"]')).toBeNull()
    expect(page.getByTestId('dashboard-recap-run-now').element().closest('form')!.getAttribute('action')).toBe('/?/recapRunNow')
    // Recap has no page of its own: its Open (top right) leads to its settings.
    await expect.element(page.getByTestId('dashboard-open-recap')).toHaveAttribute('href', '/settings#recap')
    // Owner 2026-12-20: "Refresh" in the section's head, no subline (the hint is its tooltip).
    await expect.element(page.getByTestId('dashboard-recap-run-now')).toHaveTextContent('Refresh')
    await expect.element(page.getByTestId('dashboard-recap-run-now')).toHaveAttribute('title', expect.stringMatching(/instead of waiting for the morning/))
  })

  it('no recap yet: says so and when the next one comes; switched off: says so, no Make it now; module off: no section', async () => {
    const r = renderDashboard(controller(), {
      inbox: { recap: { enabled: true, timeZone: 'Europe/Berlin', latest: null, nextAt: '2026-12-04T07:00:00.000Z' } },
    })
    await expect.element(page.getByTestId('dashboard-recap-empty')).toHaveTextContent(/No recap yet — the next one comes/)
    await expect.element(page.getByTestId('dashboard-recap-run-now')).toBeInTheDocument()
    r.unmount()
    const off = renderDashboard(controller(), { inbox: { recap: { enabled: false, timeZone: 'Europe/Berlin', latest: null, nextAt: null } } })
    await expect.element(page.getByTestId('dashboard-recap-empty')).toHaveTextContent('Your daily recap is switched off.')
    await expect.element(page.getByTestId('dashboard-recap-run-now')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('dashboard-open-recap')).toBeInTheDocument()
    off.unmount()
    renderDashboard(controller())
    await expect.element(page.getByTestId('dashboard-section-recap')).not.toBeInTheDocument()
  })

  // Wish 10323d4d: "abschließend abhaken" — a Done tick that takes the item off my list and decides nothing.
  it('Needs you items without a close of their own get Done (dashboard.inbox_done), each naming its kind and id; the sharing OK keeps its own', async () => {
    renderDashboard(controller(), {}, {
      decisionQuestions: [
        { id: 'q-1', kind: 'drive.share_file', title: 'Share it?', question: 'Share “Q4 plan”?', choices: [{ choice: 'share', label: 'Share it' }], askedAt: '2026-11-23T08:00:00.000Z' },
      ],
      moduleNotices: [
        { kind: 'module_failed', moduleId: 'invoices', name: 'Invoices', sentence: 'Invoices is switched off.', since: '2026-11-24T10:00:00.000Z' },
        { kind: 'module_sharing', sentence: 'Modules you build here are open source.' },
      ],
      questionsForMe: [
        {
          id: 'tq-1', text: 'Who has the van key?', tags: [], audience: { kind: 'company', groups: [], people: [] }, status: 'open', createdVia: 'person',
          createdAt: '2026-11-25T09:00:00.000Z', closedAt: null, author: { id: 'ony', name: 'Ony' }, answers: [], mine: false, answeredByMe: false, forMe: true,
        },
      ],
    })
    const ticks = page.getByTestId('dashboard-item-done').elements()
    const posted = ticks.map((b) => {
      const form = b.closest('form')!
      return [
        form.getAttribute('action'),
        form.querySelector<HTMLInputElement>('input[name=kind]')!.value,
        form.querySelector<HTMLInputElement>('input[name=id]')!.value,
      ]
    })
    expect(posted).toEqual(
      expect.arrayContaining([
        ['/?/inboxDone', 'approval', 'a1'],
        ['/?/inboxDone', 'decision', 'q-1'],
        ['/?/inboxDone', 'module', 'failed/invoices/2026-11-24T10:00:00.000Z'],
        ['/?/inboxDone', 'question', 'tq-1'],
      ]),
    )
    expect(posted).toHaveLength(4)
    // A quiet ✓ named for what it does.
    await expect.element(page.getByTestId('dashboard-item-done').first()).toHaveAccessibleName(/./)
    // The approval is still decided where it was raised: Review stays beside Done.
    await expect.element(page.getByTestId('overview-approval-review')).toBeInTheDocument()
  })

  it('no product signals notice (traces stay private, hubs-to-cloud D1): Needs you counts only the approval', async () => {
    renderDashboard(controller(), {}, {})
    await expect.element(page.getByText('1 waiting on you')).toBeInTheDocument()
    expect(document.querySelector('[data-embed="traces.signals-notice"]')).toBeNull()
  })

  it('Security: open findings, what could not be checked and a link, for those who get the section', async () => {
    renderDashboard(controller(), { inbox: { security: { critical: 1, attention: 2, unknown: 3, checkedAt: '2026-12-07T06:00:00.000Z', href: '/settings/security' } } })
    const row = page.getByTestId('dashboard-security')
    await expect.element(page.getByTestId('dashboard-section-security')).toHaveAttribute('data-width', 'quarter')
    await expect.element(page.getByTestId('dashboard-section-security-count')).toHaveTextContent('3')
    await expect.element(row).toHaveTextContent(/Critical: 1 · Needs attention: 2.*Could not check: 3/)
    await expect.element(row).toHaveAttribute('href', '/settings/security')
  })

  it('Security: a member has no such section', async () => {
    renderDashboard(controller(), { inbox: { security: null } })
    await expect.element(page.getByTestId('dashboard-section-needs_you')).toBeVisible()
    expect(page.getByTestId('dashboard-section-security').elements()).toHaveLength(0)
  })
})
