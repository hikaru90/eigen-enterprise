import { eq } from 'drizzle-orm'
import { normalizeUiLocale } from '$lib/i18n/ui-locale'
import type { Locale } from '$lib/paraglide/runtime'
import { authDb } from '$lib/server/db/auth-db'
import { companyLanguage } from '$lib/server/db/auth.schema'
import { userPreference } from '$lib/server/db/brain.schema'
import { effectiveUiLocale, type LanguageStore } from './language'

/**
 * Company language in Postgres (0220). authDb: the session role reads one
 * member's preference row outside their RLS scope (layout, reminders, speech).
 */
export const dbLanguageStore: LanguageStore = {
  async getCompany() {
    const [row] = await authDb
      .select({ locale: companyLanguage.locale })
      .from(companyLanguage)
      .where(eq(companyLanguage.id, 'company'))
      .limit(1)
    return row ? normalizeUiLocale(row.locale) : null
  },
  async setCompany(locale, actorId) {
    await authDb
      .insert(companyLanguage)
      .values({ id: 'company', locale, updatedBy: actorId })
      .onConflictDoUpdate({
        target: companyLanguage.id,
        set: { locale, updatedBy: actorId, updatedAt: new Date() },
      })
  },
  async getMine(userId) {
    const [row] = await authDb
      .select({ choice: userPreference.uiLocaleChoice })
      .from(userPreference)
      .where(eq(userPreference.userId, userId))
      .limit(1)
    return row?.choice ? normalizeUiLocale(row.choice) : null
  },
  async setMine(userId, locale) {
    // preferred_ui_locale mirrors an explicit choice (it is what the export carries).
    const set = locale
      ? { uiLocaleChoice: locale, preferredUiLocale: locale }
      : { uiLocaleChoice: null }
    await authDb
      .insert(userPreference)
      .values({ userId, ...set })
      .onConflictDoUpdate({ target: userPreference.userId, set: { ...set, updatedAt: new Date() } })
  },
}

/** The UI language one member sees right now (their choice, else the company's, else English). */
export const memberUiLocale = (userId: string): Promise<Locale> =>
  effectiveUiLocale(userId, dbLanguageStore)
