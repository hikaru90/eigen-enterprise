import { error, type RequestEvent } from '@sveltejs/kit'
import { MODULE_HTTP_METHODS } from '../../../contracts/official-module'
import { officialModulesReady, resolveRoute } from './mount-table'
import { moduleEvent } from './page'

/**
 * The endpoint host (plan/phase-module-releases.md §9): the handlers of every api forwarder
 * (`<prefix>/[...path]/+server.ts`). No loaded module owns the URL → 404; the module's route has
 * no handler for the method → 405 with `allow`.
 */
type Method = (typeof MODULE_HTTP_METHODS)[number]

const handler = (method: Method) => async (event: RequestEvent): Promise<Response> => {
  await officialModulesReady()
  const resolved = resolveRoute(event.url.pathname, 'api')
  if (!resolved || !resolved.route.endpoint) throw error(404, 'Not Found')
  const fn = resolved.route.endpoint[method]
  if (!fn) {
    const allow = MODULE_HTTP_METHODS.filter((m) => resolved.route.endpoint?.[m]).join(', ')
    return new Response(`${method} method not allowed`, { status: 405, headers: { allow } })
  }
  return fn(moduleEvent(event, resolved.params))
}

export const GET = handler('GET')
export const POST = handler('POST')
export const PUT = handler('PUT')
export const PATCH = handler('PATCH')
export const DELETE = handler('DELETE')
