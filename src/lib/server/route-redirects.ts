import { redirect, type Handle } from '@sveltejs/kit'
import { movedHref } from '$lib/shell/moved'

/**
 * Pure redirects: URLs whose only job is to send the visitor to another URL, answered in `handle`
 * before any load runs (round 6 X3b, cerberus 500s on GET /m/email + /m/memory). A leaf load that
 * only redirected made SvelteKit's data response return while the (nucleus) layout loads were
 * still running; the request DB was closed under them ("getDb() was called outside an active
 * request"). These routes have no load and no +page.server.ts any more; each entry keeps the old
 * target, status code and query handling exactly.
 *
 * `prefix` entries also match everything below them (the old `[...rest]` catch-alls); `exact`
 * entries match only the path itself. Redirects that depend on the person or permissions are not
 * listed here: their loads `await parent()` first (guarded by route-redirects-guard.spec.ts).
 */
type RouteRedirect =
  | { kind: 'exact'; path: string; status: 307 | 308; to: (url: URL) => string }
  | { kind: 'prefix'; path: string; status: 307 | 308; to: (rest: string, url: URL) => string }

const moved = (path: string, base: string): RouteRedirect => ({
  kind: 'prefix',
  path,
  status: 308,
  to: (rest, url) => movedHref(base, rest, url.search),
})

export const ROUTE_REDIRECTS: readonly RouteRedirect[] = [
  // Projects entry lands on Projects (plan/phase-projects-gtd.md); temporary, the URL may become a page.
  { kind: 'exact', path: '/m/memory', status: 307, to: () => '/m/memory/projects' },
  // /m/memory/tasks is a page again (owner 2026-12-20: Projects · Tasks tabs). Old links to the
  // Projects todos (#todos, #own, #assigned-…) are forwarded there by the Projects page itself.
  // Settings → Co-workers left the Company menu (32b03bf4).
  moved('/settings/coworkers', '/coworkers'),
  moved('/m/repos', '/drive/github'),
  // The business ledger is a module with its own sidebar entry (owner 2026-12-22), no Company section any more.
  moved('/ledger', '/m/business-ledger'),
  moved('/m/contacts', '/m/email/people'),
  // Email regrouped by kind of mail (Contribute d7080d17, 2026-11-16).
  { kind: 'exact', path: '/m/email/domains', status: 308, to: () => '/m/email/setup#domains' },
  moved('/m/email/company', '/m/email/transactional'),
  moved('/m/email/contacts', '/m/email/marketing/lists'),
  moved('/m/email/flows', '/m/email/marketing/flows'),
  {
    kind: 'exact',
    path: '/m/email/marketing',
    status: 307,
    // Marketing mail opens on its first section, the builder emails (2026-12-10).
    to: (url) => `/m/email/marketing/emails${url.search}`,
  },
]

/** The route directories (under src/routes/(nucleus)) these redirects replaced. */
export const ROUTE_REDIRECT_PATHS: readonly string[] = ROUTE_REDIRECTS.map((r) => r.path)

export function routeRedirectFor(url: URL): { status: number; location: string } | null {
  const path = url.pathname
  for (const r of ROUTE_REDIRECTS) {
    if (path === r.path) {
      return { status: r.status, location: r.kind === 'exact' ? r.to(url) : r.to('', url) }
    }
    if (r.kind === 'prefix' && path.startsWith(`${r.path}/`)) {
      return { status: r.status, location: r.to(path.slice(r.path.length + 1), url) }
    }
  }
  return null
}

/**
 * Throws SvelteKit's redirect for a listed URL. In `handle`, kit turns it into a 3xx for page
 * requests and into its JSON redirect payload for `__data.json` requests (event.url is already
 * stripped of the data suffix). Only GET/HEAD: the old pages had no form actions.
 */
export const handleRouteRedirects: Handle = ({ event, resolve }) => {
  const method = event.request.method
  if (method === 'GET' || method === 'HEAD') {
    const hit = routeRedirectFor(event.url)
    if (hit) redirect(hit.status as 307 | 308, hit.location)
  }
  return resolve(event)
}
