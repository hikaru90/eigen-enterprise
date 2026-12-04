import webpush from 'web-push'
import { deletePushSubscriptionById, listPushSubscriptionsForUser } from './subscription'
import { configureWebPush } from './vapid'

export type PushNotificationPayload = {
  title: string
  body: string
  url?: string
  tag?: string
  /** The app-icon badge count the service worker sets (omitted = leave the badge as is). */
  badge?: number
  /** Buttons on the notification and where each opens (wish bfee466e: Join on a ringing call). */
  actions?: Array<{ action: string; title: string; url: string }>
  /** Stays on screen until handled, where the platform allows it. */
  requireInteraction?: boolean
}

/**
 * Closes the notifications with this tag on every device and sets the badge when given (wishes
 * 0c009f9c, 562a9a75: read or done on one device, gone on all — src/lib/pwa/sw-core.ts).
 */
export type PushClearPayload = { clear: string; badge?: number }

const GONE_STATUS = new Set([404, 410])

export type SendPushResult = {
  sent: number
  failed: number
  removed: number
  errors: string[]
}

export async function sendPushToUser(
  userId: string,
  payload: PushNotificationPayload | PushClearPayload,
  options: { deviceId?: string } = {},
): Promise<SendPushResult> {
  configureWebPush()
  const all = await listPushSubscriptionsForUser(userId)
  if (all.length === 0) {
    throw new Error('No push subscriptions registered for this account')
  }
  // One device (Settings → Account → "Send test" on that device), or all of them.
  const subs = options.deviceId === undefined ? all : all.filter((s) => s.id === options.deviceId)
  if (subs.length === 0) {
    throw new Error(`No push subscription with id ${options.deviceId} for this account`)
  }

  const badge = payload.badge !== undefined ? { badge: payload.badge } : {}
  const body = JSON.stringify(
    'clear' in payload
      ? { clear: payload.clear, ...badge }
      : {
          title: payload.title,
          body: payload.body,
          url: payload.url ?? '/',
          tag: payload.tag ?? 'eigen-test',
          ...badge,
          ...(payload.actions ? { actions: payload.actions } : {}),
          ...(payload.requireInteraction !== undefined ? { requireInteraction: payload.requireInteraction } : {}),
        },
  )

  const result: SendPushResult = { sent: 0, failed: 0, removed: 0, errors: [] }

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        body,
      )
      result.sent += 1
    } catch (e) {
      result.failed += 1
      const status = getWebPushStatusCode(e)
      if (status !== undefined && GONE_STATUS.has(status)) {
        await deletePushSubscriptionById(sub.id)
        result.removed += 1
      } else {
        result.errors.push(formatPushError(e))
      }
    }
  }

  if (result.sent === 0) {
    const detail = result.errors.length > 0 ? result.errors.join('; ') : 'all endpoints failed'
    throw new Error(`Push delivery failed: ${detail}`)
  }

  return result
}

function getWebPushStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined
  if ('statusCode' in error && typeof (error as { statusCode?: unknown }).statusCode === 'number') {
    return (error as { statusCode: number }).statusCode
  }
  return undefined
}

function formatPushError(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
