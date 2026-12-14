import type { RequestEvent, RequestHandler } from '@sveltejs/kit'
import { handlePublic } from '$lib/module-host/public'
import { livePluginGateDeps } from '$lib/server/plugins/live'

/**
 * A module's public visitor surface (plan/phase-support.md §7, src/lib/module-host/public.ts).
 * Outside `(nucleus)` like `/book`, so no sign-in gate; only the request, URL and client address
 * reach the host — never `locals`, so a session cookie that came along gives the module nothing.
 */
const forward: RequestHandler = (event: RequestEvent) =>
  handlePublic({ request: event.request, url: event.url, clientIp: _clientIp(event), isActive })

async function isActive(moduleId: string): Promise<boolean> {
  return (await livePluginGateDeps.activations()).get(moduleId) === true
}

/**
 * The visitor's address. On a box, Caddy on the same machine proxies every request, so the socket
 * address is loopback for everyone; the visitor is then the last x-forwarded-for entry (the one
 * Caddy adds, ee's XFF_DEPTH=1). Earlier entries are whatever the client sent and are never trusted.
 */
export function _clientIp(event: Pick<RequestEvent, 'request' | 'getClientAddress'>): string | null {
  let socket: string
  try {
    socket = event.getClientAddress()
  } catch {
    return null
  }
  if (!LOOPBACK.test(socket)) return socket
  const xff = event.request.headers.get('x-forwarded-for')
  const last = xff?.split(',').at(-1)?.trim()
  return last || socket
}
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/

export const GET = forward
export const HEAD = forward
export const POST = forward
export const PUT = forward
export const PATCH = forward
export const DELETE = forward
export const OPTIONS = forward
