import { m } from '$lib/paraglide/messages.js'
import type { PageServerLoad } from './$types'
import { randomUUID } from 'node:crypto'
import { error, redirect } from '@sveltejs/kit'
import type { AiUsageOverview } from '$lib/ai-usage/overview'
import { periodOf, periodRange, type AiUsagePeriod } from '$lib/ai-usage/view'
import type { AiCall } from '$lib/kernel/ai-usage-tools'
import type { MyAiUsageOutput } from '$lib/kernel/member-ai-cap-tools'
import { roleCan } from '$lib/server/auth/capabilities'
import type { MemberRole } from '$lib/server/auth/roles'

/**
 * Settings → AI usage (plan/phase-ai-usage-overview.md §5), for every member (f869112e): the
 * owner and admins see the company's usage (settings.ai_usage_overview); a member sees their own,
 * folded the same way (settings.my_ai_usage with breakdown). Run through the registry as the
 * person reading it. Below the folds, the call log of the period (owner 12-21): the company's
 * calls for the owner and admins (settings.ai_calls), a member's own (settings.my_ai_calls),
 * newest first, the latest CALL_LOG_LIMIT.
 */

/** How many of the period's latest calls the log shows (the tools allow at most 200). */
const CALL_LOG_LIMIT = 100

type Person = { id: string; role: MemberRole }

/** Overridable in tests. */
export const _aiUsageDeps = {
  role: async (userId: string): Promise<MemberRole | null> => (await import('$lib/server/auth/user-role')).getUserRole(userId),
  run: async (
    person: Person,
    tool: 'settings.ai_usage_overview' | 'settings.my_ai_usage' | 'settings.ai_calls' | 'settings.my_ai_calls',
    input: object,
  ): Promise<unknown> => {
    const { kernelRolesFor } = await import('$lib/server/auth/user-role')
    const kernel = await (await import('$lib/server/boot')).appKernel()
    return kernel.registry.execute(tool, input, {
      principal: { id: person.id, kind: 'human', roles: kernelRolesFor(person.role) },
      requestId: randomUUID(),
    })
  },
}

export const load: PageServerLoad = async ({
  locals,
  url,
  parent,
}): Promise<{ period: AiUsagePeriod; scope: 'company' | 'mine'; overview: AiUsageOverview; calls: AiCall[] }> => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  const user = locals.user
  if (!user) throw redirect(302, '/login')
  const role = await _aiUsageDeps.role(user.id)
  if (role === null) error(403, 'Only members of the company can see AI usage.')
  const period = periodOf(url.searchParams.get('period'))
  if (period === null) error(400, m.settings_aiusage_choose_period())
  const range = periodRange(period, new Date())
  const person = { id: user.id, role }
  // The log covers the same whole UTC days as the folds; without a start, everything on record.
  const callsInput = { ...(range.from ? { since: `${range.from}T00:00:00Z` } : {}), limit: CALL_LOG_LIMIT }
  const callsOf = (out: unknown) => (out as { calls: AiCall[] }).calls
  if (roleCan(role, 'ai_usage.view')) {
    const [overview, calls] = await Promise.all([
      _aiUsageDeps.run(person, 'settings.ai_usage_overview', range),
      _aiUsageDeps.run(person, 'settings.ai_calls', callsInput),
    ])
    return { period, scope: 'company', overview: overview as AiUsageOverview, calls: callsOf(calls) }
  }
  const [mine, calls] = await Promise.all([
    _aiUsageDeps.run(person, 'settings.my_ai_usage', { breakdown: true, ...range }) as Promise<MyAiUsageOutput>,
    _aiUsageDeps.run(person, 'settings.my_ai_calls', callsInput),
  ])
  if (!mine.breakdown) throw new Error('settings.my_ai_usage answered without the breakdown it was asked for.')
  return { period, scope: 'mine', overview: mine.breakdown, calls: callsOf(calls) }
}
