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
 * Wish: write or speak into the composer while the assistant still works on an
 * earlier message, to steer it. The composer stays usable; the message shows in
 * the transcript at once, marked as waiting, and goes to the server (which
 * places it into the running turn); one reply answers both.
 */

const capabilities = Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Capabilities
const nav = buildShellNav([{ id: 'website', name: 'Website' }], new Map([['website', true]]), capabilities)
const children = createRawSnippet(() => ({ render: () => '<p>Page body</p>' }))

const SESSION = '00000000-0000-4000-8000-000000000001'
let chatBodies: Array<Record<string, unknown>> = []
let finishFirst!: () => void
let finishSteer!: () => void

/** An NDJSON response whose lines come now, and whose last line comes when `until` resolves. */
function ndjson(first: unknown[], until: Promise<void>, last: unknown): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const line of first) controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
      await until
      controller.enqueue(encoder.encode(`${JSON.stringify(last)}\n`))
      controller.close()
    },
  })
  return new Response(body, { headers: { 'content-type': 'application/x-ndjson' } })
}

function stubFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/assistant/conversation') {
        return Response.json({ sessionId: SESSION, turns: [], providerReady: true, isAdmin: false, approvalMode: null })
      }
      if (url === '/api/chat') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        chatBodies.push(body)
        if (chatBodies.length === 1) {
          return ndjson(
            [{ type: 'turn.accepted', sessionId: SESSION, messageId: 'm-1' }],
            new Promise((resolve) => (finishFirst = resolve)),
            { type: 'done', response: 'Report with the 2025 numbers.', sessionId: SESSION, messageId: 'r-1' },
          )
        }
        return ndjson(
          [{ type: 'turn.accepted', sessionId: SESSION, messageId: 'm-2', steering: true }],
          new Promise((resolve) => (finishSteer = resolve)),
          { type: 'done', steered: true, sessionId: SESSION },
        )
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

beforeEach(async () => {
  await page.viewport(1400, 900)
  chatBodies = []
  sessionStorage.removeItem(HANDOFF_PENDING_KEY)
  sessionStorage.removeItem(PANEL_SESSION_KEY)
  stubFetch()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('steering the chat while it works', () => {
  it('keeps the composer usable, shows the message as waiting, and one reply answers both', async () => {
    await openChat()
    const input = page.getByTestId('assistant-composer-input')
    await input.fill('Write the quarterly report')
    await page.getByTestId('assistant-send').click()
    await expect.element(page.getByTestId('assistant-busy')).toBeInTheDocument()

    // While it works: the field, the microphone and attaching stay usable; with nothing typed the button stops.
    await expect.element(input).toBeEnabled()
    await expect.element(page.getByTestId('assistant-attach')).toBeEnabled()
    await expect.element(page.getByTestId('assistant-send')).toHaveAccessibleName('Stop')

    await input.fill('Use the 2025 numbers')
    await expect.element(page.getByTestId('assistant-send')).toHaveAccessibleName('Send to steer the reply in progress')
    await page.getByTestId('assistant-send').click()

    await expect.element(page.getByText('Use the 2025 numbers')).toBeInTheDocument()
    await expect
      .element(page.getByTestId('assistant-message-steering'))
      .toHaveTextContent('Waiting — the assistant reads this at its next step')
    expect(chatBodies).toHaveLength(2)
    expect(chatBodies[1]).toMatchObject({ message: 'Use the 2025 numbers', sessionId: SESSION })
    // Still the first turn's: busy, and Stop with an empty field.
    await expect.element(page.getByTestId('assistant-busy')).toBeInTheDocument()

    finishFirst()
    finishSteer()
    await expect.element(page.getByText('Report with the 2025 numbers.')).toBeInTheDocument()
    await expect.element(page.getByTestId('assistant-message-steering')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('assistant-reply')).toHaveTextContent('Report with the 2025 numbers.')
    expect(page.getByTestId('assistant-reply').all()).toHaveLength(1)
  })
})
