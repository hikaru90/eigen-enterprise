import { and, eq, inArray, or } from 'drizzle-orm'
import { formerMemberLabel } from '$lib/members/former-member'
import { withDbUser } from '$lib/server/db'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { canonicalEntity, entityAlias } from '$lib/server/db/brain.schema'
import { calendarAttendees } from '$lib/server/db/calendar.schema'
import { callChatMessages, callTranscriptSegments } from '$lib/server/db/calls.schema'
import { upsertEntityNode } from '$lib/server/graph/age'
import { computeLexicalText } from '$lib/server/memory/lexical-text'
import { avatarBlobs } from '$lib/server/profile/avatar'

export type RemovedPerson = { id: string; name: string; email: string; avatarSha256: string | null }

/**
 * Wish f3bd0f54 (GDPR): after a member's account is deleted, nothing that
 * identifies them stays in the company. Their own memory goes with the account
 * (foreign keys cascade). What remains elsewhere is anonymized here:
 * - stored display copies of their name/email (call chat authors, call
 *   transcript speakers, calendar attendee rows) → "Former member", email cleared;
 * - other members' person entities for them (the exact name or email as the
 *   entity's key or an alias; an identity lookup of known values, not a
 *   judgment) → label "Former member", key per removed id, aliases dropped,
 *   graph vertex updated;
 * - their profile picture bytes, once no account uses them.
 */
export async function scrubRemovedMember(p: RemovedPerson): Promise<void> {
  const label = formerMemberLabel()
  await authDb
    .update(callChatMessages)
    .set({ authorName: label })
    .where(eq(callChatMessages.authorId, p.id))
  await authDb
    .update(callTranscriptSegments)
    .set({ speakerName: label })
    .where(eq(callTranscriptSegments.speakerId, p.id))
  await authDb
    .update(calendarAttendees)
    .set({ name: label, email: null })
    .where(eq(calendarAttendees.memberId, p.id))

  const surfaces = [p.name.trim(), p.email.trim()].filter((s) => s.length > 0)
  if (surfaces.length > 0)
    await anonymizePersonEntities(p.id, label, surfaces, surfaces.map(computeLexicalText))

  if (p.avatarSha256) {
    const [stillUsed] = await authDb
      .select({ id: user.id })
      .from(user)
      .where(eq(user.avatarSha256, p.avatarSha256))
      .limit(1)
    const blobs = avatarBlobs()
    if (!stillUsed && (await blobs.has(p.avatarSha256))) await blobs.remove(p.avatarSha256)
  }
}

/**
 * Across every member's memory in one pass: authDb connects as the session
 * role, which is not switched to the RLS app role (Better Auth's own pool).
 */
async function anonymizePersonEntities(
  removedId: string,
  label: string,
  surfaces: string[],
  keys: string[],
): Promise<void> {
  const touched = await authDb.transaction(async (tx) => {
    const aliased = tx
      .select({ id: entityAlias.canonicalEntityId })
      .from(entityAlias)
      .where(inArray(entityAlias.aliasText, surfaces))
    const rows = await tx
      .select({ id: canonicalEntity.id, userId: canonicalEntity.userId })
      .from(canonicalEntity)
      .where(
        and(
          eq(canonicalEntity.entityType, 'person'),
          or(inArray(canonicalEntity.canonicalKey, keys), inArray(canonicalEntity.id, aliased)),
        ),
      )
    const perOwner = new Map<string, number>()
    const out: Array<{ id: string; userId: string; canonicalKey: string }> = []
    for (const row of rows) {
      const n = (perOwner.get(row.userId) ?? 0) + 1
      perOwner.set(row.userId, n)
      const canonicalKey = `former-member:${removedId}${n === 1 ? '' : `:${n}`}`
      await tx
        .update(canonicalEntity)
        .set({ label, canonicalKey })
        .where(eq(canonicalEntity.id, row.id))
      await tx.delete(entityAlias).where(eq(entityAlias.canonicalEntityId, row.id))
      out.push({ ...row, canonicalKey })
    }
    return out
  })
  for (const e of touched) {
    await withDbUser(e.userId, () =>
      upsertEntityNode({
        id: e.id,
        userId: e.userId,
        canonicalKey: e.canonicalKey,
        label,
        entityType: 'person',
      }),
    )
  }
}
