import { and, eq, isNull, lte, or, sql } from 'drizzle-orm'
import { getDb } from '$lib/server/db'
import { userGroundingProfile } from '$lib/server/db/schema'
import { GROUNDING_PUSH_MIN_INTERVAL_MS } from '$lib/server/grounding/constants'
import type { CheckInQuestion } from '$lib/server/grounding/next-check-in'
import { loadGroundingProfileRow } from '$lib/server/grounding/profile'
import type { GroundingProfileSnapshot } from '$lib/server/grounding/types'

/**
 * Whether a check-in push may go out (onboarding welcome + milestone share this): none while the last
 * one is still unanswered (an open question notifies once), and none within the minimum interval.
 */
export function canSendGroundingPush(
  profile: Pick<GroundingProfileSnapshot, 'lastGroundingPushAt' | 'pendingCheckIn'> | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (profile?.pendingCheckIn) return false
  const last = profile?.lastGroundingPushAt
  if (!last) return true
  return nowMs - last.getTime() >= GROUNDING_PUSH_MIN_INTERVAL_MS
}

/**
 * Takes the push slot for this question and stores it as the pending check-in, in one statement with
 * the same rule as canSendGroundingPush: several captures enriched at once cross a milestone together,
 * only one of them gets true and may send.
 */
export async function claimGroundingPush(
  userId: string,
  question: CheckInQuestion,
  now: Date = new Date(),
): Promise<boolean> {
  const set = { lastGroundingPushAt: now, pendingCheckIn: question as Record<string, unknown> }
  const rows = await getDb()
    .insert(userGroundingProfile)
    .values({ userId, ...set })
    .onConflictDoUpdate({
      target: userGroundingProfile.userId,
      set: { ...set, updatedAt: now },
      setWhere: and(
        // A cleared check-in is SQL NULL or JSON null, depending on who cleared it.
        sql`coalesce(${userGroundingProfile.pendingCheckIn}, 'null'::jsonb) = 'null'::jsonb`,
        or(
          isNull(userGroundingProfile.lastGroundingPushAt),
          lte(
            userGroundingProfile.lastGroundingPushAt,
            new Date(now.getTime() - GROUNDING_PUSH_MIN_INTERVAL_MS),
          ),
        ),
      ),
    })
    .returning({ userId: userGroundingProfile.userId })
  return rows.length === 1
}

/**
 * After a successful onboarding welcome push: record the send time and
 * persist the question so notification taps can replay it. Does NOT bump
 * last_session_at — that stays deferred until answer/dismiss.
 */
export async function recordGroundingPushSent(
  userId: string,
  pendingQuestion: CheckInQuestion | null,
): Promise<void> {
  const now = new Date()
  const existing = await loadGroundingProfileRow(userId)
  const facets = existing?.facets ?? {}
  const sessionCount = existing?.sessionCount ?? 0

  await getDb()
    .insert(userGroundingProfile)
    .values({
      userId,
      facets,
      sessionCount,
      lastGroundingPushAt: now,
      pendingCheckIn: pendingQuestion as Record<string, unknown> | null,
    })
    .onConflictDoUpdate({
      target: userGroundingProfile.userId,
      set: {
        lastGroundingPushAt: now,
        pendingCheckIn: pendingQuestion as Record<string, unknown> | null,
        updatedAt: now,
      },
    })
}

/** Clear the persisted push question after the user answers or dismisses. */
export async function clearPendingCheckIn(userId: string): Promise<void> {
  const now = new Date()
  await getDb()
    .update(userGroundingProfile)
    .set({
      pendingCheckIn: null,
      updatedAt: now,
    })
    .where(eq(userGroundingProfile.userId, userId))
}
