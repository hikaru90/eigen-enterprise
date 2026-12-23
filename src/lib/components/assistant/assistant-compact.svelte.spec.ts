import { createRawSnippet } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { CAPABILITIES, type Capabilities } from '$lib/access/capabilities'
import AppShell from '$lib/components/app-shell.svelte'
import { buildShellNav } from '$lib/shell/nav'
import { HANDOFF_PENDING_KEY } from './handoff'
import { PANEL_SESSION_KEY } from './panel-session'

/**
 * Wish e4b3ffab in the real shell: the chat's Compact action (a client of
 * assistant.conversation_compact) and the quiet marker where older turns were
 * summarized for the agent. Every message stays visible.
 */

const capabilities = Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Capabilities
const nav = buildShellNav([{ id: 'website', name: 'Website' }], new Map([['website', true]]), capabilities)
const children = createRawSnippet(() => ({ render: () => '<p>Page body</p>' }))

const SESSION = '00000000-0000-4000-8000-000000000001'
let compactCalls: unknown[] = []
let compactReply: () => Response
let turns: unknown[]

function stubFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/assistant/conversation') {
        return Response.json({ sessionId: SESSION, turns, providerReady: true, isAdmin: false, approvalMode: null })
      }
      if (url === '/api/assistant/conversation/compact') {
        compactCalls.push(JSON.parse(String(init?.body)))
        return compactReply()
      }
      if (url === '/api/assistant/usage') return new Response('{}', { status: 500 })
      if (url === '/api/agent/runs') return Response.json({ runs: [] })
      throw new Error(`unexpected fetch ${url}`)
    }),
  )
}

async function openChat() {
  render(AppShell, {
    shell: { companyName: 'Kindred Digital Labs', companyLogo: null, capabilities, nav, assistant: true },
    pathname: '/m/website',
    user: { name: 'Alex', email: 'alex@k.test' },
    children,
  })
  await page.getByTestId('assistant-toggle').click()
  await expect.element(page.getByTestId('assistant-panel')).toBeInTheDocument()
}

/** Compact sits in the chat's options (owner 2026-12-23). */
async function compact() {
  await page.getByTestId('assistant-options').click()
  await page.getByTestId('assistant-compact').click()
}

beforeEach(async () => {
  await page.viewport(1400, 900)
  compactCalls = []
  turns = [
    { role: 'user', content: 'Plan the autumn menu' },
    { role: 'compaction' },
    { role: 'assistant', content: 'Pumpkin bread first.' },
  ]
  compactReply = () => Response.json({ outcome: 'compacted' })
  sessionStorage.removeItem(HANDOFF_PENDING_KEY)
  sessionStorage.removeItem(PANEL_SESSION_KEY)
  stubFetch()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('chat compaction (wish e4b3ffab)', () => {
  it('shows a stored compaction as a quiet marker between the messages, which all stay', async () => {
    await openChat()
    await expect.element(page.getByText('Plan the autumn menu')).toBeInTheDocument()
    await expect.element(page.getByTestId('assistant-compaction-marker')).toHaveTextContent('Older messages summarized for the assistant')
    await expect.element(page.getByText('Pumpkin bread first.')).toBeInTheDocument()
  })

  it('Compact asks for this chat and adds the marker', async () => {
    turns = [
      { role: 'user', content: 'Plan the autumn menu' },
      { role: 'assistant', content: 'Pumpkin bread first.' },
    ]
    await openChat()
    await expect.element(page.getByTestId('assistant-compaction-marker')).not.toBeInTheDocument()
    await compact()
    await expect.element(page.getByTestId('assistant-compaction-marker')).toBeInTheDocument()
    expect(compactCalls).toEqual([{ sessionId: SESSION }])
    await expect.element(page.getByText('Plan the autumn menu')).toBeInTheDocument()
  })

  it('says so when there is nothing to compact yet, and when it failed', async () => {
    compactReply = () => Response.json({ outcome: 'nothing_to_compact' })
    await openChat()
    await compact()
    await expect.element(page.getByTestId('assistant-compact-nothing')).toBeInTheDocument()
    compactReply = () => Response.json({ error: 'no' }, { status: 500 })
    await compact()
    await expect.element(page.getByTestId('assistant-compact-failed')).toBeInTheDocument()
  })
})

describe('the backdrop behind the chat (owner 2026-12-23)', () => {
  it('over the page on a phone: a tap on it closes the chat', async () => {
    await page.viewport(390, 780)
    await openChat()
    const backdrop = page.getByTestId('assistant-panel-backdrop')
    await expect.element(backdrop).toBeInTheDocument()
    // Dispatched: component specs load no CSS, so the backdrop has no box to point at.
    ;(backdrop.element() as HTMLElement).click()
    await expect.element(page.getByTestId('assistant-panel')).not.toBeInTheDocument()
  })

  it('not on desktop, where the chat is docked beside the page', async () => {
    await openChat()
    await expect.element(page.getByTestId('assistant-panel-backdrop')).not.toBeInTheDocument()
  })
})
