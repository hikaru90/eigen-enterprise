import type { AssistantController } from './assistant-controller.svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import type { RunSummary } from '$lib/agent-runs/feed'
import AssistantHistory from './assistant-history.svelte'

/**
 * Renaming a conversation in the History tab (Contribute 495e40bb): the
 * pencil opens an inline field, Enter saves through PATCH, Esc cancels, and
 * only the viewer's own conversations offer it.
 */

const mine: RunSummary = {
  id: 7,
  conversationKey: 'orchestrator:s-1',
  agentId: 'orchestrator',
  title: 'Kannst du mir bitte helfen, eine Website für meine Bäckerei',
  renamable: true,
  chat: true,
  running: false,
  createdAt: '2026-11-03T10:00:00.000Z',
  updatedAt: '2026-11-04T09:30:00.000Z',
}
const theirs: RunSummary = {
  ...mine,
  id: 8,
  conversationKey: 'orchestrator:s-2',
  title: 'Chat with Ada Park',
  renamable: false,
  running: true,
}

type Patch = { url: string; body: unknown }
let patches: Patch[]
let patchResponse: () => Response

function controller(): AssistantController {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/agent/runs') return Response.json({ runs: [mine, theirs] })
    if (init?.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(String(init.body)) })
      return patchResponse()
    }
    throw new Error(`unexpected fetch ${url}`)
  })
  return {
    fetch,
    newConversation: vi.fn(),
    openConversation: vi.fn(),
  } as unknown as AssistantController
}

const titles = () => page.getByTestId('assistant-history-title')

describe('assistant-history.svelte rename', () => {
  beforeEach(() => {
    patches = []
    patchResponse = () => Response.json({ run: { ...mine, title: 'Bäckerei-Website' } })
  })

  it("offers rename only on the viewer's own conversations", async () => {
    render(AssistantHistory, { assistant: controller() })
    await expect.element(titles().nth(1)).toHaveTextContent('Chat with Ada Park')
    expect(page.getByTestId('assistant-history-rename').elements()).toHaveLength(1)
  })

  it('marks a chat whose turn still runs on the server as working (wish 7cab338c)', async () => {
    render(AssistantHistory, { assistant: controller() })
    await expect.element(titles().nth(1)).toHaveTextContent('Chat with Ada Park')
    const marks = page.getByTestId('assistant-history-running')
    expect(marks.elements()).toHaveLength(1)
    await expect.element(marks).toHaveTextContent('Working…')
  })

  it('pencil → field with the current name, Enter saves the trimmed name', async () => {
    render(AssistantHistory, { assistant: controller() })
    await page.getByRole('button', { name: 'Rename conversation' }).click()
    const input = page.getByRole('textbox', { name: 'Conversation name' })
    await expect.element(input).toHaveValue(mine.title)
    await expect.element(input).toHaveFocus()
    await input.fill('  Bäckerei-Website  ')
    await userEvent.keyboard('{Enter}')
    await expect.element(titles().first()).toHaveTextContent('Bäckerei-Website')
    expect(patches).toEqual([{ url: '/api/agent/runs/7', body: { title: 'Bäckerei-Website' } }])
    expect(page.getByRole('textbox').elements()).toHaveLength(0)
  })

  it('Esc cancels without saving', async () => {
    render(AssistantHistory, { assistant: controller() })
    await page.getByRole('button', { name: 'Rename conversation' }).click()
    await page.getByRole('textbox', { name: 'Conversation name' }).fill('Something else')
    await userEvent.keyboard('{Escape}')
    await expect.element(titles().first()).toHaveTextContent(mine.title)
    expect(page.getByRole('textbox').elements()).toHaveLength(0)
    expect(patches).toEqual([])
  })

  it('refuses an empty name in place, without a request', async () => {
    render(AssistantHistory, { assistant: controller() })
    await page.getByRole('button', { name: 'Rename conversation' }).click()
    await page.getByRole('textbox', { name: 'Conversation name' }).fill('   ')
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('alert')).toHaveTextContent('A conversation needs a name.')
    expect(patches).toEqual([])
  })

  it('keeps the field open and says why when the server refuses', async () => {
    patchResponse = () =>
      Response.json(
        { error: 'Only the member who had this conversation can rename it.' },
        { status: 403 },
      )
    render(AssistantHistory, { assistant: controller() })
    await page.getByRole('button', { name: 'Rename conversation' }).click()
    await page.getByRole('textbox', { name: 'Conversation name' }).fill('Mine')
    await userEvent.keyboard('{Enter}')
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Only the member who had this conversation can rename it.')
    await expect
      .element(page.getByRole('textbox', { name: 'Conversation name' }))
      .toHaveValue('Mine')
  })
})

/** The run feed's EventSource (/api/agent/runs/[id]/events), scripted by the test. */
class FakeEventSource {
  readonly url: string
  closed = false
  #listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>()
  constructor(url: string) {
    this.url = url
    sources.push(this)
  }
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener])
  }
  emit(type: string, data: unknown): void {
    const event = new MessageEvent(type, { data: JSON.stringify(data) })
    for (const listener of this.#listeners.get(type) ?? []) listener(event)
  }
  close(): void {
    this.closed = true
  }
}
let sources: FakeEventSource[]

describe('assistant-history.svelte open (wish b1790492)', () => {
  beforeEach(() => {
    patches = []
    sources = []
    vi.stubGlobal('EventSource', FakeEventSource)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('my own chat opens back in the panel as the real chat, not the event list', async () => {
    const assistant = controller()
    render(AssistantHistory, { assistant })
    await page.getByRole('button', { name: mine.title }).click()
    expect(assistant.openConversation).toHaveBeenCalledWith(7)
  })

  it("someone else's conversation opens read-only inside the panel, not as a page beside it (wish a517fcd9)", async () => {
    const assistant = controller()
    render(AssistantHistory, { assistant })
    // No row navigates the page beside the panel.
    await expect.element(titles().nth(1)).toHaveTextContent('Chat with Ada Park')
    expect(page.getByRole('link', { name: /Chat with Ada Park/ }).elements()).toHaveLength(0)
    await page.getByRole('button', { name: /Chat with Ada Park/ }).click()
    expect(assistant.openConversation).not.toHaveBeenCalled()
    const view = page.getByTestId('assistant-history-run')
    await expect.element(view).toHaveAttribute('data-run-id', '8')
    await expect.element(page.getByTestId('assistant-history-run-title')).toHaveTextContent('Chat with Ada Park')
    // Its live feed, as on its run page.
    expect(sources.map((s) => s.url)).toEqual(['/api/agent/runs/8/events'])
    sources[0]!.emit('snapshot', { running: false, items: [{ kind: 'user_input', text: 'Wie viele Brote?' }] })
    await expect.element(page.getByTestId('run-feed-user')).toHaveTextContent('Wie viele Brote?')
    // The run page stays one explicit link away.
    expect(page.getByTestId('assistant-history-run-page').element().getAttribute('href')).toMatch(/assistant/)
    // Back: the list again, the feed closed.
    await page.getByTestId('assistant-history-back').click()
    await expect.element(titles().first()).toHaveTextContent(mine.title)
    expect(page.getByTestId('assistant-history-run').elements()).toHaveLength(0)
    expect(sources[0]!.closed).toBe(true)
  })
})

describe('assistant-history.svelte search', () => {
  const hit = { id: 'm-1', at: '2026-05-01T08:00:00.000Z', text: 'Lena wohnt in Lübeck', run_id: 7, title: 'Umzug', yours: true, person: 'Mia' }

  function searching(answer: (url: string) => Response) {
    const asked: string[] = []
    const base = controller()
    const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (!url.startsWith('/api/assistant/conversation/search')) return base.fetch(input, init)
      asked.push(url)
      return answer(url)
    }
    return { assistant: { ...base, fetch } as unknown as AssistantController, asked }
  }

  it('finds what was said in the chats, opens mine, and an empty field shows the list again', async () => {
    const { assistant, asked } = searching(() => Response.json({ total: 1, hits: [hit], next_offset: null }))
    render(AssistantHistory, { assistant })
    const field = page.getByTestId('assistant-history-search')
    await field.fill('Lübeck')
    await page.getByTestId('assistant-history-hit').click()
    expect(asked).toEqual(['/api/assistant/conversation/search?q=L%C3%BCbeck&offset=0'])
    expect(assistant.openConversation).toHaveBeenCalledWith(7)
    await field.fill('')
    await expect.element(titles().first()).toHaveTextContent(mine.title)
  })

  it('shows more on request, and says when nothing was found or the search failed', async () => {
    const more = searching((url) =>
      url.endsWith('offset=0')
        ? Response.json({ total: 2, hits: [hit], next_offset: 1 })
        : Response.json({ total: 2, hits: [{ ...hit, id: 'm-2', text: 'Lena rief an' }], next_offset: null }),
    )
    const first = render(AssistantHistory, { assistant: more.assistant })
    await page.getByTestId('assistant-history-search').fill('Lena')
    await page.getByRole('button', { name: 'Show more' }).click()
    await expect.element(page.getByTestId('assistant-history-hit').nth(1)).toHaveTextContent('Lena rief an')
    await first.unmount()

    const none = render(AssistantHistory, { assistant: searching(() => Response.json({ total: 0, hits: [], next_offset: null })).assistant })
    await page.getByTestId('assistant-history-search').fill('xyz')
    await expect.element(page.getByText('Nothing found in the chats.')).toBeVisible()
    await none.unmount()

    render(AssistantHistory, { assistant: searching(() => new Response('', { status: 500 })).assistant })
    await page.getByTestId('assistant-history-search').fill('xyz')
    await expect.element(page.getByText('The search did not work.')).toBeVisible()
  })
})
