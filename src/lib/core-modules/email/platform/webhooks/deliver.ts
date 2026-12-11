import { signWebhookBody } from './secret'

/**
 * One signed POST to a webhook endpoint (Owlery's postWebhook / captureResponseText): JSON body, HMAC
 * signature over "<timestamp>.<body>", no redirects followed, a 10 s timeout, the response text kept
 * (text and JSON only, cut at 4 KiB) for the delivery log.
 */

export const WEBHOOK_REQUEST_TIMEOUT_MS = 10_000
export const WEBHOOK_RESPONSE_TEXT_LIMIT = 4_096
export const WEBHOOK_USER_AGENT = 'eigenEnterprise-Webhook/1.0'

export type WebhookBody = {
  /** The event's id: the same on every endpoint and every retry (receivers dedupe on it). */
  id: string
  type: string
  version: string
  createdAt: string
  data: unknown
  /** This delivery (one per endpoint) and its attempt, 1-based. */
  callId: string
  attempt: number
}

export type DeliveryOutcome = { responseStatus: number; responseTimeMs: number; responseText: string | null }

export class WebhookHttpError extends Error {
  constructor(
    message: string,
    readonly statusCode: number | null,
    readonly responseTimeMs: number | null,
    readonly responseText: string | null,
  ) {
    super(message)
    this.name = 'WebhookHttpError'
  }
}

/** The headers a delivery carries (the Webhooks page documents them). */
export function webhookHeaders(secret: string, body: WebhookBody, serialized: string, timestamp: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'User-Agent': WEBHOOK_USER_AGENT,
    'X-Eigen-Event': body.type,
    'X-Eigen-Event-Id': body.id,
    'X-Eigen-Call': body.callId,
    'X-Eigen-Timestamp': timestamp,
    'X-Eigen-Signature': signWebhookBody(secret, timestamp, serialized),
    'X-Eigen-Retry': body.attempt > 1 ? 'true' : 'false',
  }
}

async function captureResponseText(response: Response): Promise<string | null> {
  const contentType = response.headers.get('content-type')
  const isText =
    contentType?.startsWith('text/') || contentType?.includes('application/json') || contentType?.includes('application/xml')
  if (!isText) return null
  const text = await response.text()
  return text.length > WEBHOOK_RESPONSE_TEXT_LIMIT ? `${text.slice(0, WEBHOOK_RESPONSE_TEXT_LIMIT)}...<truncated>` : text
}

export async function postWebhook(
  fetchFn: typeof fetch,
  params: { url: string; secret: string; body: WebhookBody; now?: () => number },
): Promise<DeliveryOutcome> {
  const clock = params.now ?? Date.now
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), WEBHOOK_REQUEST_TIMEOUT_MS)
  const serialized = JSON.stringify(params.body)
  const timestamp = clock().toString()
  const start = clock()
  try {
    const response = await fetchFn(params.url, {
      method: 'POST',
      headers: webhookHeaders(params.secret, params.body, serialized, timestamp),
      body: serialized,
      redirect: 'manual',
      signal: controller.signal,
    })
    const responseTimeMs = clock() - start
    const responseText = await captureResponseText(response)
    if (response.ok) return { responseStatus: response.status, responseTimeMs, responseText }
    throw new WebhookHttpError(`Non-2xx response: ${response.status}`, response.status, responseTimeMs, responseText)
  } catch (error) {
    const responseTimeMs = clock() - start
    if (error instanceof WebhookHttpError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new WebhookHttpError('Webhook request timed out', null, responseTimeMs, null)
    }
    throw new WebhookHttpError(error instanceof Error ? error.message : 'Unknown fetch error', null, responseTimeMs, null)
  } finally {
    clearTimeout(timeout)
  }
}
