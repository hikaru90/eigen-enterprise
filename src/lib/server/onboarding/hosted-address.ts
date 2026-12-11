import type { HostedAddressUse } from '../../../../contracts/sdk/official/published/domains/domains'
import { json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import type { MemberRole } from '$lib/server/auth/roles'
import { domainsGuard, type DomainsEvent } from '$lib/server/domains/http'
import { HostTargetError } from '$lib/server/domains/targets'

/**
 * The Domain act on a hosted box (plan/hosted-address.md §1): "Use
 * <slug>.eigenenterprise.app for now" is the registry tool
 * `domains.use_hosted_address`, run as the signed-in owner or admin — this
 * route is only its client. The Email act then picks hello@ on that domain.
 *
 *   POST /api/onboarding/hosted-address → { ok, mailDomain, siteHost, mail, sender, message }
 */

export type HostedAddressRouteDeps = {
  role: (userId: string) => Promise<MemberRole | null>
  /** domains.use_hosted_address as this person. */
  use: (userId: string) => Promise<HostedAddressUse>
}

export function hostedAddressRoute(deps: HostedAddressRouteDeps) {
  return async (event: DomainsEvent): Promise<Response> => {
    const who = await domainsGuard(event.locals, deps.role)
    if (who instanceof Response) return who
    try {
      return json({ ok: true, ...(await deps.use(who.userId)) })
    } catch (err) {
      if (err instanceof HostTargetError || (err instanceof KernelError && err.code === 'not_configured')) {
        return json({ error: err.message }, { status: 400 })
      }
      throw err
    }
  }
}
