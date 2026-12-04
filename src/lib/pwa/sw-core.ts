/**
 * The service worker's decisions, kept free of worker globals so they are
 * unit-tested (src/service-worker.ts only wires them to events).
 */

/** A button on the notification (wish bfee466e: Join on a ringing call) and where it opens. */
export type PushAction = { action: string; title: string; url: string }

export type PushPayload = {
  title: string
  body: string
  url: string
  tag: string
  badge?: number
  actions?: PushAction[]
  /** Stays on screen until handled (a ringing call), where the platform allows it. */
  requireInteraction?: boolean
}

/**
 * A clear push (wishes 0c009f9c, 562a9a75): what a notification said was dealt with on some
 * device — a conversation read, a reminder done — so every device closes the notifications
 * with this tag and sets the app-icon badge (when given) to the fresh count.
 */
export type ClearPush = { clear: string; badge?: number }

/**
 * What a push that cannot be read shows. A push must always show a
 * notification (iOS revokes subscriptions that stay silent), so a broken
 * payload is shown as broken rather than dropped or dressed up.
 */
export const UNREADABLE_PUSH: PushPayload = {
  title: 'eigenEnterprise',
  body: 'A notification arrived that could not be read. Open the app to see what is new.',
  url: '/',
  tag: 'push-unreadable',
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

const validBadge = (v: unknown) => v === undefined || (Number.isInteger(v) && (v as number) >= 0)

const validActions = (v: unknown): v is PushAction[] =>
  Array.isArray(v) &&
  v.every((a) => a && typeof a === 'object' && nonEmpty((a as PushAction).action) && nonEmpty((a as PushAction).title) && nonEmpty((a as PushAction).url))

/** The server's payload (src/lib/server/push/send.ts), validated; anything else is UNREADABLE_PUSH. */
export function parsePushPayload(data: { text(): string } | null): PushPayload | ClearPush {
  if (!data) return UNREADABLE_PUSH
  let json: unknown
  try {
    json = JSON.parse(data.text())
  } catch {
    return UNREADABLE_PUSH
  }
  if (!json || typeof json !== 'object') return UNREADABLE_PUSH
  const p = json as Record<string, unknown>
  if (p.clear !== undefined) {
    if (!nonEmpty(p.clear) || !validBadge(p.badge)) return UNREADABLE_PUSH
    return p.badge !== undefined ? { clear: p.clear, badge: p.badge as number } : { clear: p.clear }
  }
  if (!nonEmpty(p.title) || !nonEmpty(p.body) || !nonEmpty(p.url) || !nonEmpty(p.tag)) return UNREADABLE_PUSH
  if (!validBadge(p.badge)) return UNREADABLE_PUSH
  if (p.requireInteraction !== undefined && typeof p.requireInteraction !== 'boolean') return UNREADABLE_PUSH
  if (p.actions !== undefined && !validActions(p.actions)) return UNREADABLE_PUSH
  const out: PushPayload = { title: p.title, body: p.body, url: p.url, tag: p.tag }
  if (p.badge !== undefined) out.badge = p.badge as number
  if (p.actions !== undefined) out.actions = (p.actions as PushAction[]).map(({ action, title, url }) => ({ action, title, url }))
  if (p.requireInteraction !== undefined) out.requireInteraction = p.requireInteraction
  return out
}

/**
 * One notification per conversation: a newer message replaces the older one
 * (same tag) and alerts again. The icon is the company's (src/routes/app-icon).
 */
export type ShownNotificationOptions = NotificationOptions & {
  renotify: boolean
  actions?: Array<{ action: string; title: string }>
  data: { url: string; actions?: Record<string, string> }
}

export function notificationFor(p: PushPayload): { title: string; options: ShownNotificationOptions } {
  const options: ShownNotificationOptions = {
    body: p.body,
    tag: p.tag,
    renotify: true,
    data: { url: p.url },
    icon: '/app-icon/any-192.png',
    badge: '/notification-badge.png',
  }
  if (p.actions && p.actions.length > 0) {
    options.actions = p.actions.map(({ action, title }) => ({ action, title }))
    options.data = { url: p.url, actions: Object.fromEntries(p.actions.map((a) => [a.action, a.url])) }
  }
  if (p.requireInteraction !== undefined) options.requireInteraction = p.requireInteraction
  return { title: p.title, options }
}

/** What clearNotifications needs of the worker's registration (a fake in tests). */
export type ClearRegistration = {
  getNotifications(filter?: { tag?: string }): Promise<Array<{ title: string; body: string; data: unknown; close(): void }>>
  showNotification(title: string, options?: NotificationOptions & { renotify?: boolean }): Promise<void>
}

/**
 * A clear push closes every notification with its tag. A push must still show one: WebKit
 * counts a push that shows nothing against the subscription and revokes it after a few
 * (Chrome falls back to its own "updated in the background" line). So the open one is
 * replaced silently (same tag, no alert) and then closed; with nothing open for the tag
 * (swiped away already) a silent one is shown and closed at once.
 */
export async function clearNotifications(reg: ClearRegistration, tag: string): Promise<void> {
  const [open] = await reg.getNotifications({ tag })
  await reg.showNotification(open?.title ?? 'eigenEnterprise', {
    body: open?.body ?? 'Seen on another device.',
    tag,
    silent: true,
    renotify: false,
    data: open?.data ?? { url: '/' },
    icon: '/app-icon/any-192.png',
    badge: '/notification-badge.png',
  })
  for (const n of await reg.getNotifications({ tag })) n.close()
}

/** Where a tapped notification (or one of its action buttons) opens — always inside the app's own origin. */
export function notificationTarget(data: unknown, origin: string, action?: string): { href: string; path: string } {
  const d = data && typeof data === 'object' ? (data as { url?: unknown; actions?: unknown }) : {}
  const actions = d.actions && typeof d.actions === 'object' ? (d.actions as Record<string, unknown>) : {}
  const forAction = action ? actions[action] : undefined
  const raw = nonEmpty(forAction) ? forAction : nonEmpty(d.url) ? d.url : '/'
  let target = new URL(raw, origin)
  if (target.origin !== origin) target = new URL('/', origin)
  return { href: target.href, path: `${target.pathname}${target.search}${target.hash}` }
}

/**
 * The browser renewed this device's push subscription (`pushsubscriptionchange`,
 * e.g. the push service rotated it): the worker posts the new one to
 * /api/push/subscribe with the endpoint it replaces, so the server stops
 * pushing to the dead one and this device keeps getting notifications.
 */
export function renewedSubscriptionBody(
  next: PushSubscriptionJSON,
  oldEndpoint: string | null,
): PushSubscriptionJSON & { replacesEndpoint?: string } {
  if (!next.endpoint || !next.keys?.p256dh || !next.keys?.auth) {
    throw new Error('Renewed push subscription is missing its endpoint or keys')
  }
  const body = { endpoint: next.endpoint, keys: { p256dh: next.keys.p256dh, auth: next.keys.auth } }
  return oldEndpoint && oldEndpoint !== next.endpoint ? { ...body, replacesEndpoint: oldEndpoint } : body
}

export type FetchStrategy ='cache' | 'network-or-offline' | 'passthrough'

/**
 * Only the hashed app shell is served from cache (instant launch); page loads
 * go to the network and show OFFLINE_HTML when it is unreachable; data, the
 * live stream and everything else is never touched — no stale messages.
 */
export function fetchStrategy(
  req: { url: string; mode: RequestMode; method: string },
  origin: string,
  shell: ReadonlySet<string>,
): FetchStrategy {
  if (req.method !== 'GET') return 'passthrough'
  const url = new URL(req.url)
  if (url.origin !== origin) return 'passthrough'
  if (req.mode === 'navigate') return 'network-or-offline'
  if (shell.has(url.pathname)) return 'cache'
  return 'passthrough'
}

/** Shown instead of the browser's error page when the installed app opens without a connection. */
export const OFFLINE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Offline</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; font-family: system-ui, sans-serif;
    background: #ffffff; color: #000000; text-align: center; padding: 1.5rem; box-sizing: border-box; }
  @media (prefers-color-scheme: dark) { body { background: #161616; color: #f2f2f2; } }
  button { font: inherit; padding: 0.6rem 1.2rem; border-radius: 999px; border: 1px solid currentColor;
    background: transparent; color: inherit; }
</style></head>
<body><main><h1 style="font-size:1.25rem">You're offline</h1>
<p>eigenEnterprise needs a connection to load. Messages sent to you will be here when you're back.</p>
<button type="button" onclick="location.reload()">Try again</button></main></body></html>`
