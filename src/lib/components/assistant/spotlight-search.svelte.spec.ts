import { createRawSnippet } from 'svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import AppShell from '$lib/components/app-shell.svelte'
import { buildShellNav } from '$lib/shell/nav'

/**
 * Quick search in the ⌘K spotlight (wish b932e322): results from search.quick
 * (GET /api/search) as you type; arrows pick one and Enter opens it; Enter with
 * nothing picked still asks the assistant, exactly as before.
 */

const { gotoMock } = vi.hoisted(() => ({ gotoMock: vi.fn(async () => {}) }))
vi.mock('$app/navigation', async (original) => ({ ...(await original<object>()), goto: gotoMock }))

const capabilities = Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Capabilities
const nav = buildShellNav(
  [{ id: 'website', name: 'Website' }],
  new Map([['website', true]]),
  capabilities,
)
const children = createRawSnippet(() => ({ render: () => '<p>Page body</p>' }))

const RESULTS = [
  { kind: 'module', id: 'module:/calendar', title: 'Calendar', subtitle: null, href: '/calendar' },
  {
    kind: 'person',
    id: 'person:u2',
    title: 'Max Kalender',
    subtitle: 'AI co-worker',
    href: '/settings/org/u2',
  },
]

let calls: string[] = []

function stubFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.startsWith('/api/search?')) {
        const q = new URL(url, 'http://x').searchParams.get('q') ?? ''
        return Response.json({
          results:
            'calendar'.startsWith(q.toLowerCase()) || q.toLowerCase() === 'kal' ? RESULTS : [],
        })
      }
      if (url === '/api/assistant/conversation') {
        return Response.json({
          sessionId: 's-1',
          turns: [],
          providerReady: true,
          isAdmin: false,
          approvalMode: null,
        })
      }
      if (url === '/api/assistant/usage') return new Response('{}', { status: 500 })
      if (url === '/api/assistant/route') {
        return Response.json({
          outcome: 'chat',
          route: 'question',
          decisionId: 'd',
          confidence: 0.9,
          source: 'jev',
        })
      }
      if (url === '/api/chat') {
        return new Response(
          JSON.stringify({ type: 'done', response: 'ok', sessionId: 's-1' }) + '\n',
          {
            headers: { 'content-type': 'application/x-ndjson' },
          },
        )
      }
      if (url === '/api/agent/runs') return Response.json({ runs: [] })
      if (url === '/api/tts') return new Response('{}', { status: 500 })
      throw new Error(`unexpected fetch ${url}`)
    }),
  )
}

function renderShell() {
  return render(AppShell, {
    shell: {
      companyName: 'Kindred Digital Labs',
      companyLogo: null,
      capabilities,
      nav,
      assistant: true,
    },
    pathname: '/m/website',
    user: { name: 'Alex', email: 'alex@k.test' },
    children,
  })
}

const barInput = () => page.getByTestId('assistant-bar-input')
const results = () => page.getByTestId('spotlight-results')

beforeEach(async () => {
  await page.viewport(1400, 900)
  calls = []
  gotoMock.mockClear()
  localStorage.clear()
  sessionStorage.clear()
  stubFetch()
})

describe('quick search in the spotlight (wish b932e322)', () => {
  it('shows features, modules and people as you type', async () => {
    renderShell()
    await barInput().click()
    await userEvent.type(barInput(), 'cal')
    await expect.element(results()).toBeVisible()
    await expect.element(results().getByRole('option', { name: /Calendar/ })).toBeVisible()
    await expect.element(results().getByRole('option', { name: /Max Kalender/ })).toBeVisible()
    // Slow typing shows the results of "ca" first; the search for the whole word follows its delay.
    await vi.waitFor(() => expect(calls).toContain('/api/search?q=cal'))
  })

  it('arrows pick a result and Enter opens it, without asking the assistant', async () => {
    renderShell()
    await barInput().click()
    await userEvent.type(barInput(), 'cal')
    await expect.element(results()).toBeVisible()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    await expect
      .element(results().getByRole('option', { name: /Max Kalender/ }))
      .toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    await vi.waitFor(() => expect(gotoMock).toHaveBeenCalledWith('/settings/org/u2'))
    expect(calls).not.toContain('/api/assistant/route')
    await expect.element(barInput()).toHaveValue('')
    await expect.element(results()).not.toBeInTheDocument()
  })

  it('Enter with nothing picked asks the assistant as before', async () => {
    renderShell()
    await barInput().click()
    await userEvent.type(barInput(), 'cal')
    await expect.element(results()).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await vi.waitFor(() => expect(calls).toContain('/api/assistant/route'))
    expect(gotoMock).not.toHaveBeenCalled()
  })

  it('no matches: no list', async () => {
    renderShell()
    await barInput().click()
    await userEvent.type(barInput(), 'zzz')
    await vi.waitFor(() => expect(calls).toContain('/api/search?q=zzz'))
    await expect.element(results()).not.toBeInTheDocument()
  })

  it('focusing the brain mark (a link to the Company brain) does not open the spotlight (wish b3333130)', async () => {
    renderShell()
    const link = page.getByTestId('assistant-bar-brain-link')
    await expect.element(link).toHaveAttribute('href', '/m/memory/capture')
    ;(link.element() as HTMLElement).focus()
    await expect.element(page.getByTestId('assistant-spotlight')).not.toHaveAttribute('role', 'dialog')
  })
})
