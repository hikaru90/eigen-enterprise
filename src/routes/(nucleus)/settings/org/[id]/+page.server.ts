import type { Actions, PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { managerIdsOf } from '$lib/coworkers/org-tree'
import { loadEmbed, type EmbedPayload } from '$lib/module-host/embed'
import type { CoworkerView } from '$lib/ports/coworkers'
import { loadOrgPeople } from '$lib/server/org/org-people'
import { field, runAction } from '$lib/server/org/page-actions'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'
import { livePrivacy, type PrivacyReader } from '$lib/server/privacy'

/**
 * A seat's profile (plan/phase-ai-coworkers.md C5), reachable from the org
 * chart, the Messages people directory and Settings → Co-workers: the role
 * card — title, accountabilities, reports-to — and for an AI co-worker its
 * lens, model, daily cap, whether it is on and the person it answers to.
 * "Message" opens the DM through the existing messages.open_dm route. Reads
 * (org.chart, coworkers.list, coworkers.get), for every member.
 *
 * C6/C7: an AI co-worker's run log and, for owner and admins, "Would pick up"
 * are co-workers' own (the embed `coworkers.seat-runs`, placed here for a
 * co-worker's seat; its forms post to the embed). The "Got it" of a
 * co-worker's row in Needs you (?/noticeSeen → coworkers.notice_seen) is
 * posted here from the dashboard.
 */

/** Overridable in tests. */
export const _profileDeps: {
  run: PersonRunner
  role: (userId: string) => Promise<string | null>
  embed: typeof loadEmbed
  privacy: PrivacyReader
} = {
  run: personRun,
  privacy: livePrivacy,
  role: async (userId) => (await import('$lib/server/auth/user-role')).getUserRole(userId),
  embed: loadEmbed,
}

export type CoworkerCard = Pick<
  CoworkerView,
  'lens' | 'modelLabel' | 'enabled' | 'dailyCapUsd' | 'accountableHuman' | 'accountableHumans'
> & {
  /** Its @handle, the token that asks it for a turn in Messages (its slug). */
  handle: string
}

export const load: PageServerLoad = async (event) => {
  const { locals, params, parent } = event
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  const user = locals.user
  if (!user) throw redirect(302, '/login')
  const [people, role] = await Promise.all([loadOrgPeople(_profileDeps.run, user, _profileDeps.privacy), _profileDeps.role(user.id)])
  const person = people.find((p) => p.id === params.id)
  if (!person) error(404, 'No one with this seat is in the org chart.')
  let coworker: CoworkerCard | null = null
  let seatRuns: EmbedPayload | null = null
  const canManage = role === 'owner' || role === 'admin'
  if (person.kind === 'coworker') {
    const c = await _profileDeps.run<CoworkerView>(user, 'coworkers.get', { user_id: person.id })
    coworker = {
      handle: c.slug,
      lens: c.lens,
      modelLabel: c.modelLabel,
      enabled: c.enabled,
      dailyCapUsd: c.dailyCapUsd,
      accountableHuman: c.accountableHuman,
      accountableHumans: c.accountableHumans ?? (c.accountableHuman ? [c.accountableHuman] : []),
    }
    seatRuns = await _profileDeps.embed(event, 'coworkers.seat-runs')
  }
  const managers = managerIdsOf(person).map((id) => ({
    id,
    name: people.find((p) => p.id === id)?.name ?? null,
  }))
  return {
    person,
    manager: managers[0] ?? null,
    managers,
    reports: people
      .filter((p) => managerIdsOf(p).includes(person.id))
      .map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
    coworker,
    seatRuns,
    me: { id: user.id, canManage },
  }
}

export const actions: Actions = {
  /** "Got it" on a co-worker's row in Needs you: coworkers.notice_seen as the person. */
  noticeSeen: async ({ locals, request }) => {
    const user = locals.user
    if (!user) throw redirect(302, '/login')
    const runId = field(await request.formData(), 'run_id')
    const input = { run_id: runId }
    return runAction(
      'noticeSeen',
      { attempted: "Acknowledging an AI co-worker's result (Needs you)", tool: 'coworkers.notice_seen', input, log: 'settings/org/[id]' },
      () => _profileDeps.run(user, 'coworkers.notice_seen', input),
    )
  },
}
