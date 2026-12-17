import { eq, sql } from 'drizzle-orm'
import { normalizeUiLocale } from '$lib/i18n/ui-locale'
import type { Locale } from '$lib/paraglide/runtime'
import { authDb } from '$lib/server/db/auth-db'
import { companyLanguage, user } from '$lib/server/db/auth.schema'
import { userPreference } from '$lib/server/db/brain.schema'
import { effectiveUiLocale, PRODUCT_LOCALE, type LanguageStore } from './language'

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

/**
 * The language of a mail to an address (sign-in codes, invites, address changes): the account's
 * own UI language when the address belongs to one, else the company's (an invitee or a newcomer
 * sees the company default first), else English.
 */
export async function uiLocaleForEmail(email: string): Promise<Locale> {
  const [row] = await authDb
    .select({ id: user.id })
    .from(user)
    .where(eq(sql`lower(${user.email})`, email.trim().toLowerCase()))
    .limit(1)
  if (row) return memberUiLocale(row.id)
  return (await dbLanguageStore.getCompany()) ?? PRODUCT_LOCALE
}

/** The company's UI language (an invitee's first one), else English. */
export const companyUiLocale = async (): Promise<Locale> => (await dbLanguageStore.getCompany()) ?? PRODUCT_LOCALE
