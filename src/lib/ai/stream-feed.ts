/**
 * The AI feed shown while the builder's AI works (Owlery's stream-feed, ported): one line per
 * step, the system prompt and context as collapsible blocks, the model's text as it streams.
 * Client-safe; the server sends these as SSE `data:` events (modules/email/platform/design/sse.ts).
 */

export type AiFeedLine = {
  id: number
  kind: 'user' | 'step' | 'system' | 'context' | 'thinking' | 'text' | 'tool' | 'error'
  label: string
  detail?: string
  pending?: boolean
  error?: boolean
}

/** One stream event (the builder's AI events, and Owlery's Pi tool events). */
export type AiStreamEvent = {
  type: string
  message?: string
  content?: string
  delta?: string
  tool?: string
  toolName?: string
  toolCallId?: string
  isError?: boolean
}

export type AiFeedReducer = {
  feed: AiFeedLine[]
  nextId: number
  openTools: Record<string, number>
}

export function createAiFeedReducer(): AiFeedReducer {
  return { feed: [], nextId: 0, openTools: {} }
}

function appendLine(reducer: AiFeedReducer, line: Omit<AiFeedLine, 'id'>): number {
  const id = ++reducer.nextId
  reducer.feed = [...reducer.feed, { ...line, id }]
  return id
}

function patchLine(reducer: AiFeedReducer, id: number, patch: Partial<AiFeedLine>) {
  reducer.feed = reducer.feed.map((line) => (line.id === id ? { ...line, ...patch } : line))
}

function appendDelta(reducer: AiFeedReducer, kind: 'thinking' | 'text', delta: string) {
  const last = reducer.feed[reducer.feed.length - 1]
  if (last?.kind === kind) {
    patchLine(reducer, last.id, { label: last.label + delta })
    return
  }
  appendLine(reducer, { kind, label: delta })
}

/** Applies one event to the feed (mutates `reducer`); returns a status line when the event has one. */
export function applyAiStreamEvent(reducer: AiFeedReducer, event: AiStreamEvent): string | null {
  switch (event.type) {
    case 'user':
      if (event.message) appendLine(reducer, { kind: 'user', label: event.message })
      break
    case 'step':
    case 'status':
    case 'preparing':
    case 'calling_model':
    case 'saving':
      if (event.message) {
        appendLine(reducer, { kind: 'step', label: event.message })
        return event.message
      }
      break
    case 'system':
      if (event.content) appendLine(reducer, { kind: 'system', label: event.content })
      break
    case 'context':
      if (event.content) appendLine(reducer, { kind: 'context', label: event.content })
      break
    case 'thinking':
      if (event.delta) {
        appendDelta(reducer, 'thinking', event.delta)
        return 'Thinking…'
      }
      break
    case 'text':
    case 'delta':
      if (event.delta) {
        appendDelta(reducer, 'text', event.delta)
        return 'Writing…'
      }
      break
    case 'tool_start': {
      const name = event.tool ?? event.toolName ?? 'tool'
      const id = appendLine(reducer, { kind: 'tool', label: name, detail: event.message, pending: true })
      reducer.openTools[event.toolCallId ?? name] = id
      return `Using ${name}…`
    }
    case 'tool_end': {
      const name = event.tool ?? event.toolName ?? 'tool'
      const key = event.toolCallId ?? name
      const id = reducer.openTools[key]
      if (id != null) {
        patchLine(reducer, id, { pending: false, error: event.isError, detail: event.isError ? 'error' : 'done' })
        delete reducer.openTools[key]
      }
      break
    }
    case 'error':
      if (event.message) appendLine(reducer, { kind: 'error', label: event.message })
      return null
    case 'cancelled':
      if (event.message) appendLine(reducer, { kind: 'step', label: event.message })
      break
  }
  return null
}

/** Maps Owlery's progress-style payloads (`{ stage, message, delta, system, context }`) to an event. */
export function owlProgressToStreamEvent(event: { stage: string; message?: string; delta?: string; system?: string; context?: string }): AiStreamEvent | null {
  if (event.stage === 'system' && event.system) return { type: 'system', content: event.system }
  if (event.stage === 'context' && event.context) return { type: 'context', content: event.context }
  if (event.stage === 'delta' && event.delta) return { type: 'delta', delta: event.delta }
  if (event.message) return { type: event.stage, message: event.message }
  return null
}

/**
 * Reads an SSE response's `data:` events (JSON) until the stream ends; each goes to `onEvent`.
 * Unreadable lines are skipped (a keep-alive comment, a partial write).
 */
export async function readAiStream(res: Response, onEvent: (event: Record<string, unknown> & { type?: string }) => void): Promise<void> {
  if (!res.body) throw new Error('The response has no stream.')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = done ? '' : (parts.pop() ?? '')
    for (const part of parts) {
      const line = part
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.startsWith('data:'))
      if (!line) continue
      let event: Record<string, unknown>
      try {
        event = JSON.parse(line.slice(5).trim()) as Record<string, unknown>
      } catch {
        continue
      }
      onEvent(event)
    }
    if (done) return
  }
}
