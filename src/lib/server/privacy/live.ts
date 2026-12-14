import { eq } from 'drizzle-orm'
import { authDb } from '$lib/server/db/auth-db'
import { companyPrivacy, user } from '$lib/server/db/auth.schema'
import { privacyView, PRIVACY_OFF, type PrivacyPerson, type PrivacySetting, type PrivacyView } from './rule'

/**
 * Privacy mode in Postgres (company_privacy, migration 0282): no row = off. Read fresh on every
 * call — one small row, plus the members' kinds only while the mode is on — so a change by
 * settings.privacy_mode_set is seen by the very next read (nothing to go stale).
 */

const ROW = 'company'

export async function readPrivacySetting(): Promise<PrivacySetting> {
  const [row] = await authDb
    .select({ on: companyPrivacy.privacyMode, shown: companyPrivacy.shownUserIds })
    .from(companyPrivacy)
    .where(eq(companyPrivacy.id, ROW))
    .limit(1)
  return row ? { on: row.on, shownUserIds: row.shown } : { on: false, shownUserIds: [] }
}

export async function writePrivacySetting(setting: PrivacySetting, actorId: string): Promise<void> {
  const values = { privacyMode: setting.on, shownUserIds: [...setting.shownUserIds], updatedBy: actorId }
  await authDb
    .insert(companyPrivacy)
    .values({ id: ROW, ...values })
    .onConflictDoUpdate({ target: companyPrivacy.id, set: { ...values, updatedAt: new Date() } })
}

/** The company's members as the rule needs them (people and AI co-workers). */
async function privacyPeople(): Promise<PrivacyPerson[]> {
  return authDb.select({ id: user.id, kind: user.kind }).from(user)
}

/** The privacy rule as it stands now, for one viewer (null: no viewer). */
export async function privacyFor(viewerId: string | null): Promise<PrivacyView> {
  const setting = await readPrivacySetting()
  if (!setting.on) return PRIVACY_OFF
  return privacyView(setting, await privacyPeople(), viewerId)
}
