import { json } from '@sveltejs/kit'
import { getPort } from '$lib/module-host/ports'
import type { HubInstallAuth, HubInstallRequest } from '$lib/ports/contribute-hub'

/**
 * Where the two hubs meet, outside both modules so neither imports the other: the module hub (an
 * official module loaded from its bundle, modules/module-hub/http.ts) authenticates the installs
 * calling /api/hub/modules/* with the contribute hub's check (installs, signature, revoked, replay
 * guard, rate limit) — contribute-hub's port `contribute-hub.install-auth`, looked up per call.
 * Its refusal is answered as is (status, code, message).
 */

export type { HubInstallRequest }

/** The contribute hub refused the install's signed request (401 / 403 / 429). */
export class HubInstallRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HubInstallRefused'
  }
}

/** The contribute hub's authentication of one signed install request; throws HubInstallRefused when it does not hold. */
export async function authenticateHubInstall(req: HubInstallRequest): Promise<{ installId: string }> {
  const out = await (await getPort<HubInstallAuth>('contribute-hub.install-auth')).authenticate(req)
  if (!out.ok) throw new HubInstallRefused(out.status, out.code, out.message)
  return { installId: out.installId }
}

/** The answer to a contribute hub refusal (HubInstallRefused), or null for any other error. */
export function hubErrorResponse(err: unknown): Response | null {
  if (err instanceof HubInstallRefused) return json({ error: err.message, code: err.code }, { status: err.status })
  return null
}
