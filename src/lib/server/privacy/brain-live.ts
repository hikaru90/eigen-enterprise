import { eq, inArray } from 'drizzle-orm'
import { companyDb } from '$lib/server/db'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { brainEntity, brainEntityAlias } from '$lib/server/db/company-graph.schema'
import { brainWikiPage } from '$lib/server/db/company-wiki.schema'
import { privacyFor } from './live'
import { BRAIN_PRIVACY_OFF, brainPrivacy, type BrainPrivacy, type HiddenIdentity } from './brain'
import { PRIVACY_LABELS } from './rule'

/**
 * The identifiers of the members hidden from one viewer, as the brain knows them ($lib/server/privacy/brain):
 * their name and sign-in address (user table), their brain entity with every entity merged into it,
 * its label and aliases, and their person pages — live or removed (a removed page still has a
 * history, and old pages still link to its slug). Read fresh on every call; off: nothing is read.
 */
export async function brainPrivacyFor(viewerId: string | null): Promise<BrainPrivacy> {
  const view = await privacyFor(viewerId)
  if (!view.on) return BRAIN_PRIVACY_OFF
  const humans = await authDb.select({ id: user.id, name: user.name, email: user.email }).from(user).where(eq(user.kind, 'human'))
  const hidden = humans.filter((h) => view.isHidden(h.id))
  if (hidden.length === 0) return brainPrivacy([], PRIVACY_LABELS.hidden())
  const db = companyDb()
  const ids = hidden.map((h) => h.id)
  const own = await db.select({ id: brainEntity.id, userId: brainEntity.memberUserId, label: brainEntity.label }).from(brainEntity).where(inArray(brainEntity.memberUserId, ids))
  const merged = own.length
    ? await db.select({ id: brainEntity.id, into: brainEntity.mergedInto, label: brainEntity.label }).from(brainEntity).where(inArray(brainEntity.mergedInto, own.map((e) => e.id)))
    : []
  const entityIds = [...own.map((e) => e.id), ...merged.map((e) => e.id)]
  const aliases = entityIds.length
    ? await db.select({ entityId: brainEntityAlias.entityId, label: brainEntityAlias.label }).from(brainEntityAlias).where(inArray(brainEntityAlias.entityId, entityIds))
    : []
  const pages = await db
    .select({ id: brainWikiPage.id, slug: brainWikiPage.slug, entityKey: brainWikiPage.entityKey })
    .from(brainWikiPage)
    .where(inArray(brainWikiPage.entityKey, ids.map((id) => `person:${id}`)))
  const identities: HiddenIdentity[] = hidden.map((h) => {
    const mine = own.filter((e) => e.userId === h.id)
    const mineIds = new Set([...mine.map((e) => e.id), ...merged.filter((m) => mine.some((e) => e.id === m.into)).map((m) => m.id)])
    const myPages = pages.filter((p) => p.entityKey === `person:${h.id}`)
    return {
      userId: h.id,
      terms: [
        h.name,
        h.email,
        ...mine.map((e) => e.label),
        ...merged.filter((m) => mineIds.has(m.id)).map((m) => m.label),
        ...aliases.filter((a) => mineIds.has(a.entityId)).map((a) => a.label),
      ],
      entityIds: [...mineIds],
      pageSlugs: myPages.map((p) => p.slug),
      pageIds: myPages.map((p) => p.id),
    }
  })
  return brainPrivacy(identities, PRIVACY_LABELS.hidden())
}
