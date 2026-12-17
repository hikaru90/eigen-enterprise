import type { Locale } from '$lib/paraglide/runtime'
import { m } from '$lib/paraglide/messages.js'
import { MemberError, type Actor } from './service'

/**
 * Company language (wish 1fa4af6f): the owner or an admin sets the company's
 * default UI language; a member who never chose their own sees it; a member's
 * own explicit choice always wins. With neither set the app speaks English,
 * the product's language (a legit state, not a fallback). Tools:
 * members.get_company_language / set_company_language (admin),
 * members.get_my_language / set_my_language (every member).
 */

export type LanguageStore = {
  /** null = the company never chose one. */
  getCompany(): Promise<Locale | null>
  setCompany(locale: Locale, actorId: string): Promise<void>
  /** null = this member follows the company default. */
  getMine(userId: string): Promise<Locale | null>
  setMine(userId: string, locale: Locale | null): Promise<void>
}

export type LanguageDeps = { store: LanguageStore }

export const PRODUCT_LOCALE: Locale = 'en'

export type CompanyLanguageView = { locale: Locale | null; effective: Locale }
export type MyLanguageView = {
  locale: Locale | null
  companyDefault: Locale | null
  effective: Locale
}

function assertCanManage(actor: Actor): void {
  if (actor.role !== 'owner' && actor.role !== 'admin') {
    throw new MemberError('forbidden', m.members_err_company_language())
  }
}

function assertMember(actor: Actor): void {
  if (!actor.role) throw new MemberError('forbidden', m.members_err_language_members_only())
}

/** The language a member sees: their own choice, else the company default, else English. */
export async function effectiveUiLocale(userId: string, store: LanguageStore): Promise<Locale> {
  const [mine, company] = await Promise.all([store.getMine(userId), store.getCompany()])
  return mine ?? company ?? PRODUCT_LOCALE
}

export async function readCompanyLanguage(
  actor: Actor,
  deps: LanguageDeps,
): Promise<CompanyLanguageView> {
  assertCanManage(actor)
  const locale = await deps.store.getCompany()
  return { locale, effective: locale ?? PRODUCT_LOCALE }
}

export async function setCompanyLanguage(
  actor: Actor,
  input: { locale: Locale },
  deps: LanguageDeps,
): Promise<CompanyLanguageView> {
  assertCanManage(actor)
  await deps.store.setCompany(input.locale, actor.id)
  return { locale: input.locale, effective: input.locale }
}

export async function readMyLanguage(actor: Actor, deps: LanguageDeps): Promise<MyLanguageView> {
  assertMember(actor)
  const [locale, companyDefault] = await Promise.all([
    deps.store.getMine(actor.id),
    deps.store.getCompany(),
  ])
  return { locale, companyDefault, effective: locale ?? companyDefault ?? PRODUCT_LOCALE }
}

export async function setMyLanguage(
  actor: Actor,
  input: { locale: Locale | null },
  deps: LanguageDeps,
): Promise<MyLanguageView> {
  assertMember(actor)
  await deps.store.setMine(actor.id, input.locale)
  return readMyLanguage(actor, deps)
}

/** In-memory store (tests). */
export function memoryLanguageStore(): LanguageStore {
  let company: Locale | null = null
  const mine = new Map<string, Locale>()
  return {
    getCompany: async () => company,
    setCompany: async (locale) => {
      company = locale
    },
    getMine: async (userId) => mine.get(userId) ?? null,
    setMine: async (userId, locale) => {
      if (locale) mine.set(userId, locale)
      else mine.delete(userId)
    },
  }
}
