import { readFile } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'
import {
  PUBLIC_HTTP_METHODS,
  PUBLIC_PREFIX,
  PUBLIC_STATIC_SEGMENT,
  visitorPrincipal,
  type PublicHttpMethod,
  type PublicRoute,
  type PublicSurface,
} from '../../../contracts/sdk/official/public'
import { OFFICIAL_MODULE_CLIENT_DIR, type OfficialModuleJson } from '../../../contracts/official-module'
import { FixedWindowLimiter } from './rate-limit'
import { getLoadedModule, matchPattern, officialModulesReady } from './mount-table'

/**
 * The public visitor surface host (plan/phase-support.md §7): every request under
 * `/pub/<module id>/…` (src/routes/pub/[...path]/+server.ts). Like `/book`, it lives outside the
 * `(nucleus)` group, so no sign-in gate runs; unlike any core route it hands the module NO request
 * locals: the handler sees a visitor principal with no rights, whatever session cookie came along.
 *
 * Order per request: owner module → route → allowed origins (module data; none = 403) → rate
 * limits (per IP, per visitor token; 429) → preflight or handler → CORS / frame-ancestors headers.
 */

export type PublicRequest = {
  request: Request
  url: URL
  clientIp: string | null
  /** Is the module switched on (Settings › Plugins)? A switched-off module's public surface is a 404. */
  isActive: (moduleId: string) => Promise<boolean>
}

const limiter = new FixedWindowLimiter()
/** Test seam: a fresh limiter state. */
export function resetPublicRateLimits(): void {
  limiter.clear()
}

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/
const ALLOWED_HEADERS = 'content-type, authorization, last-event-id, x-ee-visitor'

/** Checks the module's origin list: exact `scheme://host[:port]`, lowercase, no path. Throws on a bad entry. */
export function checkOrigins(moduleId: string, origins: readonly string[]): string[] {
  if (!Array.isArray(origins)) throw new Error(`module ${moduleId}: allowedOrigins did not return an array`)
  for (const o of origins)
    if (typeof o !== 'string' || !ORIGIN.test(o))
      throw new Error(
        `module ${moduleId}: allowed origin ${JSON.stringify(o)} is not scheme://host[:port] (lowercase, no path, no "*")`,
      )
  return [...origins]
}

/** Checks a surface a module built against its module.json (loader, at load time). */
export function checkPublicSurface(json: OfficialModuleJson, surface: unknown): PublicSurface | undefined {
  const where = `module ${json.id} ${json.version}`
  if (surface === undefined) {
    if (json.public) throw new Error(`${where}: module.json declares public, its server entry has no publicSurface`)
    return undefined
  }
  if (!json.public) throw new Error(`${where}: its server entry has a publicSurface, module.json does not declare public`)
  const s = surface as PublicSurface
  if (!s || !Array.isArray(s.routes)) throw new Error(`${where}: publicSurface(ctx) returned no routes array`)
  if (typeof s.allowedOrigins !== 'function') throw new Error(`${where}: publicSurface has no allowedOrigins function`)
  if (typeof s.visitorToken !== 'function') throw new Error(`${where}: publicSurface has no visitorToken function`)
  for (const k of ['perIp', 'perVisitor'] as const) {
    const w = s.rateLimit?.[k]
    if (!w || !Number.isInteger(w.limit) || w.limit < 1 || !(w.windowSeconds > 0))
      throw new Error(`${where}: publicSurface.rateLimit.${k} must be { limit: positive integer, windowSeconds: > 0 }`)
  }
  for (const r of s.routes) {
    if (r.kind !== 'page' && r.kind !== 'endpoint') throw new Error(`${where}: public route ${r.pattern} has kind ${r.kind}`)
    if (!r.pattern.startsWith('/')) throw new Error(`${where}: public route ${r.pattern} must start with /`)
    if (r.pattern.split('/')[1] === PUBLIC_STATIC_SEGMENT)
      throw new Error(`${where}: public route ${r.pattern}: /${PUBLIC_STATIC_SEGMENT} is reserved for static files`)
  }
  const files = Object.keys(s.static ?? {}).sort().join(',')
  if (files !== [...json.public.static].sort().join(','))
    throw new Error(`${where}: publicSurface.static has [${files}], module.json public.static lists [${json.public.static.join(', ')}]; they must be equal`)
  for (const [name, f] of Object.entries(s.static ?? {}))
    if (!f.contentType || !f.file || normalize(f.file).startsWith('..') || f.file.startsWith('/'))
      throw new Error(`${where}: static file ${name} needs a relative file under client/ and a contentType`)
  return s
}

const text = (status: number, body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } })

function bestRoute(routes: PublicRoute[], path: string) {
  let best: { route: PublicRoute; params: Record<string, string>; rank: number[] } | null = null
  for (const route of routes) {
    const hit = matchPattern(route.pattern, path)
    if (!hit) continue
    if (!best || compare(hit.rank, best.rank) > 0) best = { route, params: hit.params, rank: hit.rank }
  }
  return best
}
function compare(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1)
    if (d !== 0) return d
  }
  return 0
}

/** Response headers may be immutable (a fetched Response); copy into a fresh one when so. */
/**
 * The page's own CSP with the host's `frame-ancestors 'self' <origins>` in place of any `frame-ancestors`
 * the module sent (the host alone decides who may frame a public page); only the host's directive when
 * the module sent no CSP.
 */
export function mergeFrameAncestors(moduleCsp: string | null, allowed: string[]): string {
  const host = `frame-ancestors 'self' ${allowed.join(' ')}`
  if (!moduleCsp) return host
  const kept = moduleCsp
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && d.split(/\s+/)[0].toLowerCase() !== 'frame-ancestors')
  return [...kept, host].join('; ')
}

function withHeaders(res: Response, set: Record<string, string>, drop: string[] = []): Response {
  try {
    for (const h of drop) res.headers.delete(h)
    for (const [k, v] of Object.entries(set)) res.headers.set(k, v)
    return res
  } catch {
    const headers = new Headers(res.headers)
    for (const h of drop) headers.delete(h)
    for (const [k, v] of Object.entries(set)) headers.set(k, v)
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  }
}

async function serveStatic(moduleDir: string, surface: PublicSurface, name: string, method: string): Promise<Response> {
  const cors = { 'access-control-allow-origin': '*', vary: 'origin' }
  if (method === 'OPTIONS')
    return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, HEAD' } })
  if (method !== 'GET' && method !== 'HEAD') return text(405, `${method} method not allowed`, { allow: 'GET, HEAD' })
  const entry = Object.hasOwn(surface.static ?? {}, name) ? surface.static?.[name] : undefined
  if (!entry) return text(404, 'Not Found')
  const root = join(moduleDir, OFFICIAL_MODULE_CLIENT_DIR)
  const path = normalize(join(root, entry.file))
  if (!path.startsWith(root + sep)) throw new Error(`static file ${name} resolves outside the module's client dir`)
  const body = await readFile(path)
  return new Response(method === 'HEAD' ? null : body, {
    headers: {
      ...cors,
      'content-type': entry.contentType,
      // The loader must pick up a new module version within minutes; revalidate after that.
      'cache-control': 'public, max-age=300, must-revalidate',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'cross-origin',
    },
  })
}

export async function handlePublic(req: PublicRequest): Promise<Response> {
  await officialModulesReady()
  const { request, url } = req
  const method = request.method.toUpperCase()
  const segs = url.pathname.slice(PUBLIC_PREFIX.length).split('/').filter(Boolean)
  const moduleId = segs[0]
  const module = moduleId ? getLoadedModule(moduleId) : undefined
  const surface = module?.publicSurface
  if (!module || !surface) return text(404, 'Not Found')
  // A switched-off module answers nothing to visitors (its pages and APIs are gated for members too).
  if (!(await req.isActive(module.id))) return text(404, 'Not Found')
  const rest = segs.slice(1)

  if (rest[0] === PUBLIC_STATIC_SEGMENT && rest.length === 2)
    return serveStatic(module.dir, surface, decodeURIComponent(rest[1]), method)

  const path = `/${rest.join('/')}`
  const hit = bestRoute(surface.routes, path)
  if (!hit) return text(404, 'Not Found')
  const { route, params } = hit

  const allowed = checkOrigins(
    module.id,
    await surface.allowedOrigins({ url, params, route: route.pattern, request }),
  )
  if (allowed.length === 0) return text(403, 'This site is not allowed to use this page.')
  const origin = request.headers.get('origin')
  const crossOrigin = origin !== null && origin !== url.origin
  if (route.kind === 'endpoint' && crossOrigin && !allowed.includes(origin))
    return text(403, 'This origin is not allowed.', { vary: 'origin' })

  // Rate limits: per IP always, per visitor token when there is one.
  if (!req.clientIp) throw new Error(`public request to ${url.pathname}: the client address is unknown, so it cannot be rate-limited`)
  const visitorToken = surface.visitorToken(request, url)
  const wait =
    limiter.take(`${module.id}:ip:${req.clientIp}`, surface.rateLimit.perIp) ??
    (visitorToken ? limiter.take(`${module.id}:v:${visitorToken}`, surface.rateLimit.perVisitor) : null)
  const corsFor = (): Record<string, string> =>
    crossOrigin ? { 'access-control-allow-origin': origin as string, vary: 'origin' } : { vary: 'origin' }
  if (wait !== null) return text(429, 'Too many requests.', { 'retry-after': String(wait), ...corsFor() })

  const methods = PUBLIC_HTTP_METHODS.filter((m) => route.handlers[m])
  if (method === 'OPTIONS') {
    if (route.kind !== 'endpoint') return text(405, 'OPTIONS method not allowed', { allow: methods.join(', ') })
    return new Response(null, {
      status: 204,
      headers: {
        ...corsFor(),
        'access-control-allow-methods': methods.join(', '),
        'access-control-allow-headers': ALLOWED_HEADERS,
        'access-control-max-age': '600',
      },
    })
  }
  const handler = route.handlers[method as PublicHttpMethod]
  if (!handler) return text(405, `${method} method not allowed`, { allow: methods.join(', '), ...corsFor() })

  const res = await handler({
    request,
    url,
    params,
    clientIp: req.clientIp,
    visitor: visitorPrincipal(module.id, visitorToken, origin),
  })
  if (route.kind === 'page')
    return withHeaders(
      res,
      { 'content-security-policy': mergeFrameAncestors(res.headers.get('content-security-policy'), allowed), vary: 'origin' },
      ['x-frame-options'],
    )
  return withHeaders(res, corsFor())
}
