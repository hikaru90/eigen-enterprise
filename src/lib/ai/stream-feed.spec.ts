import { describe, expect, it } from 'vitest'
import { applyAiStreamEvent, createAiFeedReducer, owlProgressToStreamEvent, readAiStream } from './stream-feed'

// Ported from Owlery's stream-feed.test.ts, plus the SSE reader the studio uses.
describe('stream-feed', () => {
  it('records system and context blocks', () => {
    const reducer = createAiFeedReducer()
    applyAiStreamEvent(reducer, { type: 'system', content: 'You edit email HTML.' })
    applyAiStreamEvent(reducer, { type: 'context', content: '# Email design\n- primary: #111111' })
    expect(reducer.feed.map((l) => l.kind)).toEqual(['system', 'context'])
  })

  it('appends streamed text to one line and returns a status', () => {
    const reducer = createAiFeedReducer()
    expect(applyAiStreamEvent(reducer, { type: 'step', message: 'Writing…' })).toBe('Writing…')
    applyAiStreamEvent(reducer, { type: 'text', delta: '<table' })
    applyAiStreamEvent(reducer, { type: 'text', delta: '>' })
    expect(reducer.feed.at(-1)).toMatchObject({ kind: 'text', label: '<table>' })
  })

  it('opens and closes tool lines', () => {
    const reducer = createAiFeedReducer()
    applyAiStreamEvent(reducer, { type: 'tool_start', toolName: 'edit', toolCallId: 't1' })
    applyAiStreamEvent(reducer, { type: 'tool_end', toolName: 'edit', toolCallId: 't1' })
    expect(reducer.feed[0]).toMatchObject({ kind: 'tool', pending: false, detail: 'done' })
  })

  it('maps owl progress events', () => {
    expect(owlProgressToStreamEvent({ stage: 'system', system: 'sys' })).toEqual({ type: 'system', content: 'sys' })
    expect(owlProgressToStreamEvent({ stage: 'delta', delta: '{' })).toEqual({ type: 'delta', delta: '{' })
  })

  it('reads SSE data events across chunks', async () => {
    const text = 'data: {"type":"step","message":"a"}\n\n: keepalive\n\ndata: {"type":"done","ok":true}\n\n'
    const bytes = new TextEncoder().encode(text)
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += 5) c.enqueue(bytes.subarray(i, i + 5))
        c.close()
      },
    })
    const seen: unknown[] = []
    await readAiStream(new Response(body), (e) => seen.push(e))
    expect(seen).toEqual([
      { type: 'step', message: 'a' },
      { type: 'done', ok: true },
    ])
  })
})
