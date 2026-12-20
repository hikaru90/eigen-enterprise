import type { PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { officialModulesReady, resolveRoute } from '$lib/module-host/mount-table'
import { load as officialModulePage } from '$lib/module-host/page'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { refuseSwitchedOffPage } from '$lib/server/plugins/page-guard'
import { moduleOverview } from '$lib/server/overview/overview'
import { humanContext, overviewResultSources } from '$lib/server/overview/sources'

/**
 * Modules whose page lives at its own named route: no second entry under /m.
 * Brand = /brand (phase-cohesion §3).
 */
const OWN_PAGE = new Set(['brand'])

/**
 * /m/[moduleId]: one module's page — header, results (the same read-only
 * sources as /overview) and its settings slot. An inactive module renders as
 * "Not active"; only an id the registry doesn't know is a 404. Website's own
 * page (/m/website, with its recent activity) is the official module's, so it
 * is forwarded like any other official module page.
 */
export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  // A switched-off plugin's page: the switched-off page in the shell, before any of its data loads.
  refuseSwitchedOffPage(event.locals)
  // An official module that mounts a page at its own /m/<id> owns this URL (plan/phase-module-
  // releases.md §9): this route outranks the /m/[moduleId]/[...path] forwarder, so it forwards.
  await officialModulesReady()
  if (resolveRoute(`/m/${event.params.moduleId}`, 'page')?.route.page) {
    const { island } = await officialModulePage(event)
    return { island, module: null }
  }
  const kernel = await appKernel()
  const manifest = kernel.modules.get(event.params.moduleId)
  // Internal modules (the agent's own machinery) have no owner-facing page.
  if (!manifest || manifest.internal === true || OWN_PAGE.has(manifest.id))
    throw error(404, 'No such module')

  const userId = event.locals.user.id
  const isAdmin = await isUserAdmin(userId)
  const active = (await kernel.activations.get(manifest.id)) === true
  const module = await moduleOverview(manifest, active, {
    registry: kernel.registry,
    ctx: humanContext(userId, isAdmin),
    canReadResults: isAdmin,
    resultSources: overviewResultSources(),
    isRegistered: (id) => kernel.modules.get(id) !== undefined,
  })

  return { island: null, module }
}

/** Form actions of an official module's page at /m/<id> (the page host's dispatcher). */
export { actions } from '$lib/module-host/page'
