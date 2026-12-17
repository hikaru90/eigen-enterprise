import { m } from '$lib/paraglide/messages.js'
import type { OwlAiEvent } from './ai'

/**
 * The builder's AI routes answer as Server-Sent Events (Owlery's owl-ai / owl-pi-edit streams):
 * one `data:` JSON event per step or piece of text, then `{ type: 'done', … }` with the result,
 * or `{ type: 'error', message }` / `{ type: 'cancelled' }`. The client's Stop or leaving the page
 * aborts the work (the gateway call stops, nothing is applied).
 */

const HEARTBEAT_MS = 20_000

export function aiStreamResponse(signal: AbortSignal, work: (emit: (e: OwlAiEvent) => void, signal: AbortSignal) => Promise<Record<string, unknown>>): Response {
  const encoder = new TextEncoder()
  const ac = new AbortController()
  const onAbort = () => ac.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  let closed = false
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        if (!closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
      }
      const beat = setInterval(() => {
        if (!closed) controller.enqueue(encoder.encode(': keepalive\n\n'))
      }, HEARTBEAT_MS)
      try {
        const result = await work((e) => send(e), ac.signal)
        send({ type: 'done', ...result })
      } catch (err) {
        if (ac.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          send({ type: 'cancelled', message: m.email_design_stopped() })
        } else {
          const message = err instanceof Error ? err.message : String(err)
          if (!(err instanceof Error) || !KNOWN.has(err.name)) console.error('[email.builder-ai] failed', err)
          send({ type: 'error', message })
        }
      } finally {
        clearInterval(beat)
        signal.removeEventListener('abort', onAbort)
        closed = true
        controller.close()
      }
    },
    cancel() {
      ac.abort()
    },
  })
  return new Response(body, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  })
}

/** Failures whose message is already the plain sentence for the person (no stack in the journal). */
const KNOWN = new Set(['OwlAiError', 'MailDesignError', 'TemplateError', 'LlmNotConfiguredError', 'LlmHttpError', 'LlmDailyCapError', 'AiCreditEmptyError', 'AiBudgetNotSetError', 'WebFetchError', 'LlmCutShortError'])
