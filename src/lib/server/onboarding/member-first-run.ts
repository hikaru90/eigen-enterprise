import { and, desc, eq, isNotNull, sql } from 'drizzle-orm'
import { m } from '$lib/paraglide/messages.js'
import { getUserRole } from '$lib/server/auth/user-role'
import { getDb } from '$lib/server/db'
import { authDb } from '$lib/server/db/auth-db'
import { memberInvite, user } from '$lib/server/db/auth.schema'
import { chatMessage, chatSession } from '$lib/server/db/brain.schema'
import { userPreference } from '$lib/server/db/schema'
import { isCompanyProviderReady } from '$lib/server/llm/provider-ready'
import { companyOnboardingFor, joinedTheCompany } from '$lib/server/members/joined'

/**
 * The member first-run (plan/member-first-run.md): the welcome on `/` for a
 * person who joined an existing company (an accepted invite or open join).
 * The owner (and an invited admin while no provider works) gets the company
 * onboarding instead (companyOnboardingFor, src/lib/server/members/joined.ts);
 * harness accounts never see product surfaces.
 */

/** Who sees the member first-run: a joined member, not yet welcomed, not a harness account. */
export function memberFirstRunFor(input: {
  harness: boolean
  companyOnboarding: boolean
  welcomeCompleted: boolean
}): boolean {
  return !input.harness && !input.companyOnboarding && !input.welcomeCompleted
}

/** One person on the team act: picture, name and org-chart position. */
export type FirstRunTeammate = { id: string; name: string; image: string | null; title: string | null }

/** What the member first-run shows (the page load hands it to member-welcome.svelte). */
export type MemberFirstRun = {
  firstName: string | null
  companyName: string | null
  /** Who invited them; null for open join or when the inviter is no longer in the company. */
  inviterName: string | null
  team: FirstRunTeammate[]
}

/** The slice of an org.chart entry (modules/coworkers/tools.ts) the team act needs. */
export type OrgChartPerson = {
  id: string
  name: string
  image: string | null
  kind: 'human' | 'coworker'
  title: string | null
}

/** The people here (org.chart): humans only — AI co-workers are not the team being introduced — and never the newcomer. */
export function firstRunTeam(people: OrgChartPerson[], selfId: string): FirstRunTeammate[] {
  return people
    .filter((p) => p.kind === 'human' && p.id !== selfId)
    .map(({ id, name, image, title }) => ({ id, name, image, title }))
}

/** The inviter's name from the org chart; null when they are not (any longer) in the company. */
export function inviterNameIn(people: OrgChartPerson[], inviterId: string | null): string | null {
  if (!inviterId) return null
  return people.find((p) => p.id === inviterId && p.kind === 'human')?.name ?? null
}

/** Who sent the accepted invite for this email (the newest one); null when they joined without one (open join). */
export async function inviterIdFor(email: string): Promise<string | null> {
  const [row] = await authDb
    .select({ invitedBy: memberInvite.invitedBy })
    .from(memberInvite)
    .where(and(sql`lower(${memberInvite.email}) = ${email.trim().toLowerCase()}`, isNotNull(memberInvite.acceptedAt)))
    .orderBy(desc(memberInvite.acceptedAt))
    .limit(1)
  return row?.invitedBy ?? null
}

/**
 * The company brain's first words to a new member: fixed text in their
 * language (no LLM call), so the handoff is instant and the same for everyone.
 */
export function memberWelcomeTurn(firstName: string | null, companyName: string | null): string {
  const greeting = firstName ? m.member_welcome_brain_greeting({ name: firstName }) : m.member_welcome_brain_greeting_unnamed()
  const intro = companyName ? m.member_welcome_brain_intro({ company: companyName }) : m.member_welcome_brain_intro_unnamed()
  return `${greeting} ${intro}`
}

/**
 * Seeds the brain's welcome as the first turn of a new conversation of this
 * person (a 'default' chat_session, so the assistant panel opens on it —
 * src/lib/server/chat/current-conversation.ts). A later message continues the
 * session, and the brain sees its own greeting in the history. Fails loud.
 */
export async function seedMemberWelcomeTurn(
  db: ReturnType<typeof getDb>,
  userId: string,
  text: string,
): Promise<{ sessionId: string }> {
  return db.transaction(async (tx) => {
    const [session] = await tx
      .insert(chatSession)
      .values({ userId, mode: 'default', title: '' })
      .returning({ id: chatSession.id })
    if (!session) throw new Error('Seeding the brain’s welcome: no chat session was created.')
    await tx.insert(chatMessage).values({ sessionId: session.id, userId, role: 'assistant', content: text })
    return { sessionId: session.id }
  })
}

/**
 * The member first-run's state for one account, read the way the `/` load
 * reads it: whether it is still to do, and whether the company has a working
 * provider (a brain to hand off to).
 */
export async function memberFirstRunState(account: { id: string; email: string }): Promise<{
  pending: boolean
  providerReady: boolean
}> {
  const [authUser] = await authDb.select({ accountKind: user.accountKind }).from(user).where(eq(user.id, account.id)).limit(1)
  const providerReady = await isCompanyProviderReady()
  const role = await getUserRole(account.id)
  const companyOnboarding = companyOnboardingFor({
    role,
    invited: role !== 'owner' && (await joinedTheCompany(account)),
    providerReady,
  })
  const [pref] = await getDb()
    .select({ welcomeCompletedAt: userPreference.welcomeCompletedAt })
    .from(userPreference)
    .where(eq(userPreference.userId, account.id))
    .limit(1)
  return {
    pending: memberFirstRunFor({
      harness: authUser?.accountKind === 'harness',
      companyOnboarding,
      welcomeCompleted: pref?.welcomeCompletedAt != null,
    }),
    providerReady,
  }
}
