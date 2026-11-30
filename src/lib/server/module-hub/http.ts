import { json } from '@sveltejs/kit'
import { HUB_ERROR_STATUS, HubError } from '../../../../modules/contribute-hub/errors'

/**
 * Where the two hubs meet, outside both modules so neither imports the other:
 * the module hub (an official module loaded from its bundle, modules/module-hub/http.ts)
 * authenticates the installs calling /api/hub/modules/* with the contribute
 * hub's `authenticate` (installs, signature, revoked, replay guard, rate
 * limit), which the core owns. HubError → its status.
 */

export type HubInstallRequest = { method: string; path: string; headers: Headers; body: string }

/** The contribute hub's authentication of one signed install request. */
export async function authenticateHubInstall(req: HubInstallRequest): Promise<{ installId: string }> {
  const [{ contributeHubDeps }, { authenticate }] = await Promise.all([
    import('../../../../modules/contribute-hub/live'),
    import('../../../../modules/contribute-hub/service'),
  ])
  return authenticate(await contributeHubDeps(), req)
}

/** The answer to a contribute hub refusal (HubError), or null for any other error. */
export function hubErrorResponse(err: unknown): Response | null {
  if (err instanceof HubError) return json({ error: err.message, code: err.code }, { status: HUB_ERROR_STATUS[err.code] })
  return null
}
