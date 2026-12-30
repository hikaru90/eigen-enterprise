import { applyAiStreamEvent, createAiFeedReducer, readAiStream, type AiFeedReducer, type AiStreamEvent } from '$lib/ai/stream-feed'
import { m } from '$lib/paraglide/messages.js'
import type { OwlDoc } from '../../../core-modules/email/platform/templates/owl/studio'

/** One run of the email's AI (…/emails/<id>/ai/<mode>), streamed; used by the line under the email and by the AI dialog. */
export type OwlAiMode = 'compose' | 'copy' | 'edit'
export type OwlAiOutcome =
  | { kind: 'done'; doc: OwlDoc; subject: string | null; sessionId: string | null; ignored: string[] }
  | { kind: 'stopped'; message: string }
  | { kind: 'failed'; message: string }

export async function runOwlAi(o: {
  endpoint: string
  mode: OwlAiMode
  body: Record<string, unknown>
  signal: AbortSignal
  /** Keeps the feed of an earlier run (follow-ups). */
  reducer?: AiFeedReducer
  onstatus: (status: string) => void
  onfeed?: (reducer: AiFeedReducer) => void
}): Promise<OwlAiOutcome> {
  const reducer = o.reducer ?? createAiFeedReducer()
  let out: OwlAiOutcome = { kind: 'failed', message: m.email_ai_no_result() }
  try {
    const res = await fetch(`${o.endpoint}/${o.mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(o.body),
      signal: o.signal,
    })
    if (!res.ok) {
      const answer = (await res.json().catch(() => null)) as { message?: string } | null
      return { kind: 'failed', message: answer?.message ?? m.email_ai_failed({ status: res.status }) }
    }
    await readAiStream(res, (event) => {
      if (event.type === 'done') {
        const doc = event.doc as OwlDoc | undefined
        if (doc)
          out = {
            kind: 'done',
            doc,
            subject: typeof event.subject === 'string' ? event.subject : null,
            sessionId: typeof event.sessionId === 'string' ? event.sessionId : null,
            ignored: Array.isArray(event.ignored) ? (event.ignored as string[]) : [],
          }
      } else if (event.type === 'error') out = { kind: 'failed', message: String(event.message ?? m.email_ai_failed({ status: 500 })) }
      else if (event.type === 'cancelled') out = { kind: 'stopped', message: String(event.message ?? m.email_ai_stopped()) }
      else {
        const status = applyAiStreamEvent(reducer, event as AiStreamEvent)
        o.onfeed?.(reducer)
        if (status) o.onstatus(status)
      }
    })
    return out
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return { kind: 'stopped', message: m.email_ai_stopped() }
    return { kind: 'failed', message: err instanceof Error ? err.message : String(err) }
  }
}

/** Forgets an edit conversation on the server. */
export async function endOwlAiSession(endpoint: string, sessionId: string): Promise<void> {
  await fetch(`${endpoint}/edit`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId }) }).catch(() => null)
}
