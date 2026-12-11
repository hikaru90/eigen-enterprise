/**
 * Route files of an official module (scripts/module-build/README.md: `routes/<url path>/+server.ts`
 * under an `api` mount of release.json): the event the core's endpoint host hands an endpoint and
 * the handler type. Structurally a subset of SvelteKit's RequestEvent (the host passes the whole
 * event); a module on the SDK types its endpoints with these instead of the core's module-kit.
 */
export type ModuleRequestEvent<P extends Record<string, string> = Record<string, string>> = {
  request: Request
  url: URL
  params: P
}

export type RequestHandler<P extends Record<string, string> = Record<string, string>> = (
  event: ModuleRequestEvent<P>,
) => Response | Promise<Response>

// ── wave 5 groundwork (messages/calls on the SDK, appended): CSRF rule, slow bodies, embeds ───────
import type { OfficialModuleContext } from './module'

/**
 * The cross-site form rule (SvelteKit's `csrf.checkOrigin`, run by the core as its first `handle`;
 * moved here from src/lib/server/csrf.ts, which re-exports it): a POST/PUT/PATCH/DELETE with a form
 * Content-Type is refused unless its Origin is the app's own — except the paths other servers call by
 * design, each authenticated on its own (SNS-signed SES events and inbound mail, RFC 8058 one-click
 * unsubscribe, the LiveKit webhook's JWT). A module's spec checks its endpoints against the same rule.
 */
export const CSRF_EXEMPT_PATHS: readonly string[] = ['/api/mail/ses-events', '/api/mail/ses-inbound', '/api/mail/unsubscribe', '/api/calls/livekit']

const FORM_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain', 'application/x-sveltekit-formdata'])
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export function isCsrfExempt(pathname: string): boolean {
  return CSRF_EXEMPT_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

/** True when SvelteKit's checkOrigin rule would refuse this request (exempt paths excluded). */
export function isForbiddenCrossSiteForm(request: Request, url: URL): boolean {
  if (!UNSAFE.has(request.method)) return false
  const type = (request.headers.get('content-type') ?? '').split(';', 1)[0]!.trim().toLowerCase()
  if (!FORM_TYPES.has(type)) return false
  if (request.headers.get('origin') === url.origin) return false
  return !isCsrfExempt(url.pathname)
}

export function csrfRefusal(request: Request): Response {
  const message = `Cross-site ${request.method} form submissions are forbidden`
  if (request.headers.get('accept') === 'application/json') {
    return new Response(JSON.stringify({ message }), { status: 403, headers: { 'content-type': 'application/json' } })
  }
  return new Response(message, { status: 403 })
}

/**
 * Request bodies with an idle deadline (the core's $lib/server/http/body-deadline; the 2026-12-03
 * outage): `read` runs on a guarded body that is cancelled when the client sends nothing for the
 * idle window, and the read then throws the core's stalled error — `isStalled(err)` recognises it and
 * `stalledResponse()` is the 408 with the sentence people see.
 */
export type ModuleHttp = {
  readBodyWithIdleDeadline<T>(request: Request, read: (request: Request) => Promise<T>, opts?: { idleMs?: number }): Promise<T>
  isStalled(err: unknown): boolean
  stalledResponse(): Response
}

/**
 * One module's island placed inside another module's page (plan/phase-module-releases.md §11):
 * `load(event, '<id>.<name>')` in the host page's load, null when that module is not loaded or is
 * switched off (nothing renders). The payload is the core's island payload, opaque to the module:
 * the page hands it to the kit's embed renderer unchanged.
 */
export type ModuleEmbedPayload = { embed: string; id: string; version: string } & Record<string, unknown>
export type ModuleEmbeds = {
  load(event: ModuleRequestEvent, fullName: string): Promise<ModuleEmbedPayload | null>
}

/** What the host adds to a module's context for these services. */
export type WithHttp = { http: ModuleHttp }
export type WithEmbeds = { embeds: ModuleEmbeds }

/** The request-body helpers of this module's context; throws when the host injected none. */
export function httpOf(ctx: OfficialModuleContext): ModuleHttp {
  const http = (ctx as OfficialModuleContext & Partial<WithHttp>).http
  if (!http) throw new Error(`module ${ctx.moduleId}: its context has no http service (the core's module host injects ctx.http)`)
  return http
}

/** The embed loader of this module's context; throws when the host injected none. */
export function embedsOf(ctx: OfficialModuleContext): ModuleEmbeds {
  const embeds = (ctx as OfficialModuleContext & Partial<WithEmbeds>).embeds
  if (!embeds) throw new Error(`module ${ctx.moduleId}: its context has no embed loader (the core's module host injects ctx.embeds)`)
  return embeds
}
