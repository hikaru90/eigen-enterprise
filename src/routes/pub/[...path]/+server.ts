import type { RequestEvent, RequestHandler } from '@sveltejs/kit'
import { handlePublic } from '$lib/module-host/public'

/**
 * A module's public visitor surface (plan/phase-support.md §7, src/lib/module-host/public.ts).
 * Outside `(nucleus)` like `/book`, so no sign-in gate; only the request, URL and client address
 * reach the host — never `locals`, so a session cookie that came along gives the module nothing.
 */
const forward: RequestHandler = (event: RequestEvent) =>
  handlePublic({ request: event.request, url: event.url, clientIp: clientIp(event) })

function clientIp(event: RequestEvent): string | null {
  try {
    return event.getClientAddress()
  } catch {
    return null
  }
}

export const GET = forward
export const HEAD = forward
export const POST = forward
export const PUT = forward
export const PATCH = forward
export const DELETE = forward
export const OPTIONS = forward
