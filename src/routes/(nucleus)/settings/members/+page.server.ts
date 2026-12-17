import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { error, fail, redirect } from '@sveltejs/kit'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import { PLAN_OWNER_ONLY } from '$lib/kernel/plan-tools'
import type { PlanUsage } from '$lib/plan/plan'
import { roleCan } from '$lib/server/auth/capabilities'
import { errorReport } from '$lib/server/errors/report'
import {
  createGroup,
  deleteGroup,
  groupDeps,
  listGroups,
  updateGroup,
  humanActor,
  inviteMember,
  listMembers,
  MemberError,
  memberDeps,
  removeMember,
  setMemberRole,
  invitableRole,
  openJoinDeps,
  readOpenJoin,
  setOpenJoin,
} from '$lib/server/members'
import { readCompanyLanguage, setCompanyLanguage } from '$lib/server/members/language'
import { dbLanguageStore } from '$lib/server/members/language-db'

/**
 * Settings → Members: the owner and admins see who belongs to the company,
 * invite people with a role (a one-time link to copy; also emailed when
 * company mail is set up), change roles, remove members (their sessions end:
 * deleting the user cascades to its sessions), and manage groups. The
 * owner can't be demoted or removed (service rules). The person clicking is
 * the decision, so this page calls the members service directly; the agent
 * goes through the approval-gated members.* tools. Open join (members.open_join)
 * is switched here too: the same service as members.set_open_join.
 */

/** The hosting plan (the same port as settings.plan_get / settings.plan_upgrade). Overridable in tests. */
export const _planDeps = {
  /** null: no plan (self-hosted), so nothing to show. */
  usage: async (): Promise<PlanUsage | null> => {
    const { currentPlan, planGate } = await import('$lib/server/plan')
    return currentPlan() ? planGate.usage() : null
  },
  portalUrl: async (): Promise<string> => (await import('$lib/server/plan')).billingPortalUrl(),
  upgrade: async (input: { seatCents: number; confirmedBy: string }): Promise<void> => (await import('$lib/server/plan')).upgradePlan(input),
}

/**
 * Privacy mode, shown read-only here (phase-privacy-mode.md P1: no toggle; owner and admins switch
 * it with settings.privacy_mode_set). Overridable in tests.
 */
export const _privacyDeps = {
  read: async (): Promise<{ on: boolean; shownUserIds: readonly string[] }> =>
    (await import('$lib/server/privacy/live')).readPrivacySetting(),
}

/** Privacy mode as this page shows it: on/off and who stays shown (real names: owner and admins only). */
function privacyLine(
  setting: { on: boolean; shownUserIds: readonly string[] },
  members: ReadonlyArray<{ id: string; name: string; email: string }>,
): { on: boolean; shownPeople: Array<{ id: string; name: string; email: string }> } {
  const shown = new Set(setting.shownUserIds)
  return {
    on: setting.on,
    shownPeople: members.filter((m) => shown.has(m.id)).map((m) => ({ id: m.id, name: m.name, email: m.email })),
  }
}

export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  const user = event.locals.user
  if (!user) throw redirect(302, '/login')
  const actor = await humanActor(user.id)
  if (!roleCan(actor.role, 'members.manage'))
    error(403, 'Only the owner or an admin can manage members.')
  const deps = await memberDeps()
  const [list, groups, openJoin, companyLanguage, plan, privacy] = await Promise.all([
    listMembers(actor, deps),
    listGroups(actor, await groupDeps()),
    readOpenJoin(actor, await openJoinDeps()),
    readCompanyLanguage(actor, { store: dbLanguageStore }),
    _planDeps.usage(),
    _privacyDeps.read(),
  ])
  return {
    ...list,
    groups,
    ...openJoin,
    privacy: privacyLine(privacy, list.members),
    companyLanguage: companyLanguage.locale,
    plan,
    me: { id: user.id, role: actor.role },
    companyName: deps.companyName,
  }
}

type MembersAction =
  | 'invite'
  | 'setRole'
  | 'remove'
  | 'createGroup'
  | 'updateGroup'
  | 'deleteGroup'
  | 'setOpenJoin'
  | 'setCompanyLanguage'
  | 'billing'

const ATTEMPTED: Record<MembersAction, string> = {
  invite: 'Inviting someone (Settings → Members)',
  setRole: "Changing a member's role (Settings → Members)",
  remove: 'Removing a member (Settings → Members)',
  createGroup: 'Creating a group (Settings → Members)',
  updateGroup: 'Changing a group (Settings → Members)',
  deleteGroup: 'Deleting a group (Settings → Members)',
  setOpenJoin: 'Switching open join (Settings → Members)',
  setCompanyLanguage: 'Setting the company language (Settings → Members)',
  billing: 'Opening payment and invoices (Settings → Members)',
}

/** What the agent may see of the form: ids, role and group fields — never the invitee's address. */
function agentInput(action: MembersAction, form: FormData): Record<string, unknown> {
  const str = (k: string) => form.get(k)?.toString() ?? ''
  switch (action) {
    case 'invite':
      return { role: str('role') }
    case 'setRole':
      return { userId: str('userId'), role: str('role') }
    case 'remove':
      return { userId: str('userId') }
    case 'deleteGroup':
      return { groupId: str('groupId') }
    case 'setOpenJoin':
      return { on: str('on') }
    case 'billing':
      return {}
    case 'setCompanyLanguage':
      return { locale: str('locale') }
    case 'createGroup':
    case 'updateGroup':
      return {
        ...(action === 'updateGroup' ? { groupId: str('groupId') } : {}),
        name: str('name'),
        memberIds: form.getAll('memberIds').map(String),
      }
  }
}

async function act<T extends Record<string, unknown> | void>(
  event: Parameters<Actions[string]>[0],
  action: MembersAction,
  run: (form: FormData) => Promise<T>,
) {
  const user = event.locals.user
  if (!user) throw redirect(302, '/login')
  const form = await event.request.formData()
  try {
    const extra = await run(form)
    return { action, ok: true as const, ...(extra ?? {}) }
  } catch (err) {
    const member = err instanceof MemberError || (err instanceof KernelError && (err.code === 'plan_limit' || err.code === 'invalid_input'))
    if (!member) console.error(`[settings/members] ${action} failed`, err)
    const report = errorReport(err, {
      attempted: ATTEMPTED[action],
      input: agentInput(action, form),
      plain: (e) => (e instanceof Error ? e.message : String(e)),
      nextSteps: [
        member
          ? `The members service (src/lib/server/members) refused this with MemberError code "${err.code}"; the sentence says why. The service rules (the owner cannot be demoted or removed, roles) are intended.`
          : 'The members service failed unexpectedly (src/lib/server/members). The server journal has the stack.',
      ],
    })
    if (member) return fail(err.code === 'forbidden' ? 403 : 400, { action, ...report })
    return fail(500, { action, ...report })
  }
}

export const actions: Actions = {
  /** Payment and invoices: on to Stripe's customer portal. The owner's alone (the card and the invoices are theirs). */
  billing: async (event) => {
    let url = ''
    const out = await act(event, 'billing', async () => {
      if ((await humanActor(event.locals.user!.id)).role !== 'owner') throw new MemberError('forbidden', m.settings_members_billing_owner_only())
      url = await _planDeps.portalUrl()
    })
    if (url) redirect(303, url)
    return out
  },
  invite: (event) =>
    act(event, 'invite', async (form) => {
      const role = invitableRole.safeParse(form.get('role')?.toString())
      if (!role.success) throw new MemberError('invalid_role', m.settings_members_pick_role())
      const actor = await humanActor(event.locals.user!.id)
      // The owner ticked "I agree to … per month": the price they saw goes along, and only that price is accepted.
      const accepted = form.get('acceptSeatCents')?.toString()
      if (accepted !== undefined) {
        if (actor.role !== 'owner') throw new MemberError('forbidden', PLAN_OWNER_ONLY)
        const seatCents = Number(accepted)
        if (!Number.isSafeInteger(seatCents) || seatCents <= 0) throw new MemberError('invalid_input', m.settings_members_price_missing())
        // Nobody upgrades for an invite that can't be made.
        const email = z.email().safeParse(form.get('email')?.toString().trim().toLowerCase())
        if (!email.success) throw new MemberError('invalid_email', m.settings_members_invalid_email())
        if (await (await memberDeps()).store.findMemberByEmail(email.data)) throw new MemberError('already_member', m.settings_members_already_member({ email: email.data }))
        await _planDeps.upgrade({ seatCents, confirmedBy: event.locals.user!.email })
      }
      const out = await inviteMember(
        actor,
        { email: form.get('email')?.toString() ?? '', role: role.data },
        await memberDeps(),
      )
      // The link goes back to the inviter once, to copy into a message (W-4).
      return { inviteUrl: out.url, inviteEmail: out.email, emailed: out.emailed }
    }),
  setRole: (event) =>
    act(event, 'setRole', async (form) => {
      const role = invitableRole.safeParse(form.get('role')?.toString())
      if (!role.success) throw new MemberError('invalid_role', m.settings_members_pick_role())
      await setMemberRole(
        await humanActor(event.locals.user!.id),
        { userId: form.get('userId')?.toString() ?? '', role: role.data },
        await memberDeps(),
      )
    }),
  remove: (event) =>
    act(event, 'remove', async (form) => {
      await removeMember(
        await humanActor(event.locals.user!.id),
        { userId: form.get('userId')?.toString() ?? '' },
        await memberDeps(),
      )
    }),
  createGroup: (event) =>
    act(event, 'createGroup', async (form) => {
      await createGroup(
        await humanActor(event.locals.user!.id),
        {
          name: form.get('name')?.toString() ?? '',
          description: form.get('description')?.toString() ?? '',
          memberIds: form.getAll('memberIds').map(String),
        },
        await groupDeps(),
      )
    }),
  updateGroup: (event) =>
    act(event, 'updateGroup', async (form) => {
      await updateGroup(
        await humanActor(event.locals.user!.id),
        {
          groupId: form.get('groupId')?.toString() ?? '',
          name: form.get('name')?.toString() ?? '',
          description: form.get('description')?.toString() ?? '',
          memberIds: form.getAll('memberIds').map(String),
        },
        await groupDeps(),
      )
    }),
  deleteGroup: (event) =>
    act(event, 'deleteGroup', async (form) => {
      await deleteGroup(
        await humanActor(event.locals.user!.id),
        { groupId: form.get('groupId')?.toString() ?? '' },
        await groupDeps(),
      )
    }),
  setOpenJoin: (event) =>
    act(event, 'setOpenJoin', async (form) => {
      const raw = form.get('on')?.toString()
      if (raw !== 'true' && raw !== 'false')
        throw new MemberError('invalid_input', m.settings_members_open_join_on_off())
      return setOpenJoin(
        await humanActor(event.locals.user!.id),
        { on: raw === 'true' },
        await openJoinDeps(),
      )
    }),
  setCompanyLanguage: (event) =>
    act(event, 'setCompanyLanguage', async (form) => {
      const raw = form.get('locale')?.toString()
      if (raw !== 'en' && raw !== 'de')
        throw new MemberError('invalid_input', m.settings_members_pick_language())
      await setCompanyLanguage(
        await humanActor(event.locals.user!.id),
        { locale: raw },
        { store: dbLanguageStore },
      )
    }),
}
