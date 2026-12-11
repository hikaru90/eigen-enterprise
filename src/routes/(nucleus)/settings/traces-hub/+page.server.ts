import type { PageServerLoad } from './$types'
import { randomUUID } from 'node:crypto'
import { error } from '@sveltejs/kit'
import { STATS_GROUPS, type HubStats, type StatsGroup } from '../../../../../contracts/sdk/official'
import { requireCapability } from '$lib/server/auth/require-capability'
import { kernelRolesFor } from '$lib/server/auth/roles'
import { appKernel } from '$lib/server/boot'

/** The trace hub's module id (an official module loaded from its bundle: the core does not import it). */
const TRACE_HUB_MODULE_ID = 'trace-hub'

/**
 * The makers' hub page (plan/traces-phone-home.md T4): what every box shared — error rate and
 * p95 by tool, model or version over the last 30 days. Only where the trace-hub module is on;
 * a client of trace_hub.stats, run as the signed-in owner or admin.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
  const reason = 'Only the owner or an admin can read the product signals hub.'
  const { user, role } = await requireCapability(locals, 'company.manage', reason)
  if (!role) error(403, reason)
  const kernel = await appKernel()
  if (!(await kernel.activations.get(TRACE_HUB_MODULE_ID))) error(404, 'This server is not the product signals hub.')
  const by = url.searchParams.get('by')
  const groupBy: StatsGroup = (STATS_GROUPS as readonly string[]).includes(by ?? '') ? (by as StatsGroup) : 'tool'
  const stats = (await kernel.registry.execute(
    'trace_hub.stats',
    { group_by: groupBy, days: 30 },
    { principal: { id: user.id, kind: 'human', roles: kernelRolesFor(role) }, requestId: randomUUID() },
  )) as HubStats
  return { groupBy, groups: STATS_GROUPS, ...stats }
}
