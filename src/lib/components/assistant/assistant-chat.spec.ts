import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssistantChat } from './assistant-chat.svelte'

/**
 * How a streamed turn ends when it does not finish (wish c08b7460): only the person's own Stop
 * says "Stopped." (a quiet status, not an error); a stream the browser cut off is an error, said
 * honestly and logged where it is raised.
 */

const encoder = new TextEncoder()
const line = (payload: unknown) => encoder.encode(`${JSON.stringify(payload)}\n`)

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

const conversation = {
  turns: [],
  sessionId: null,
  providerReady: true,
  isAdmin: false,
  approvalMode: null,
  running: false,
}

const usage = { spentToday: 0, dailyCap: null }

/** A chat whose /api/chat answers with `chatStream(signal)`. */
function chatWith(chatStream: (signal: AbortSignal | null | undefined) => ReadableStream<Uint8Array>) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/assistant/conversation')) return json(conversation)
    if (url === '/api/assistant/usage') return json(usage)
    if (url === '/api/chat') {
      return new Response(chatStream(init?.signal), {
        status: 200,
        headers: { 'content-type': 'application/x-ndjson' },
      })
    }
    throw new Error(`unexpected fetch ${url}`)
  }) as unknown as typeof globalThis.fetch
  return new AssistantChat({ fetch, speak: () => {}, cancelSpeak: () => {} })
}

/** The turn is accepted, then hangs until its request is aborted (the fetch's AbortError). */
const hanging = (signal: AbortSignal | null | undefined) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(line({ type: 'turn.accepted', sessionId: 's-1', messageId: 'm-1' }))
      signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')))
    },
  })

/** The browser cancels the request itself (no Stop): the body errors with an AbortError. */
let cutOff: (() => void) | null = null
const cutByBrowser = () =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(line({ type: 'turn.accepted', sessionId: 's-1', messageId: 'm-1' }))
      cutOff = () => controller.error(new DOMException('Fetch is aborted', 'AbortError'))
    },
  })

const lastEntry = (chat: AssistantChat) => chat.entries.at(-1)

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 1))
  }
  throw new Error('condition never held')
}

afterEach(() => {
  vi.restoreAllMocks()
  cutOff = null
})

describe('AssistantChat: how an unfinished turn ends', () => {
  it("the person's Stop says Stopped. as a quiet status — not an error, nothing logged", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const chat = chatWith(hanging)
    const sending = chat.send('Answer Lena in #general')
    await until(() => chat.busy && chat.sessionId === 's-1')

    chat.stop()
    await sending

    expect(lastEntry(chat)).toMatchObject({ role: 'assistant', content: 'Stopped.', stopped: true })
    expect(lastEntry(chat)).not.toHaveProperty('failed')
    expect(chat.busy).toBe(false)
    expect(errors).not.toHaveBeenCalled()
  })

  it('a stream the browser cut off (no Stop) is an honest error, logged where it is raised', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const chat = chatWith(cutByBrowser)
    const sending = chat.send('Answer Lena in #general')
    await until(() => chat.busy && cutOff !== null && chat.sessionId === 's-1')

    cutOff!()
    await sending

    const entry = lastEntry(chat)
    expect(entry).toMatchObject({ role: 'assistant', failed: true })
    expect(entry).not.toHaveProperty('stopped')
    expect(entry && 'content' in entry ? entry.content : '').not.toBe('Stopped.')
    expect(entry && 'content' in entry ? entry.content : '').toBe(
      'The connection to the assistant broke off before the reply arrived. The reply may still finish: open this chat again in a moment to see it.',
    )
    expect(chat.busy).toBe(false)
    expect(errors).toHaveBeenCalledWith(
      '[assistant] chat stream cut off without a Stop',
      expect.objectContaining({ sessionId: 's-1', error: expect.objectContaining({ name: 'AbortError' }) }),
    )
  })
})
