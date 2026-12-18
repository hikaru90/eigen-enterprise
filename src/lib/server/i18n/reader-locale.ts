import { cookieName, type Locale } from '$lib/paraglide/runtime'
import { normalizeUiLocale } from '$lib/i18n/ui-locale'
import { demoGuestUiLocale } from '$lib/server/demo/guest-access'
import type { ReaderLocaleHost, ReaderRequestEvent } from '../../../../contracts/sdk/official/reader-locale'

/**
 * The core side of `readerLocale` / `toolLocale` / `personLocale` / `companyLocale`
 * (contracts/sdk/official/reader-locale.ts): the same rules as the root layout's language
 * (src/routes/+layout.server.ts) and the mails' (uiLocaleForEmail). Pure over its reads.
 */
export type ReaderLocaleReads = {
  /** A member's UI language (their choice, else the company's, else English): memberUiLocale. */
  member(userId: string): Promise<Locale>
  /** The company's UI language; null when none is set. */
  company(): Promise<Locale | null>
  isDemoGuest(userId: string): Promise<boolean>
}

/** The language cookie of a request, or undefined. */
export function languageCookie(request: Request): string | undefined {
  const header = request.headers.get('cookie')
  if (!header) return undefined
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() === cookieName) return decodeURIComponent(part.slice(eq + 1).trim())
  }
  return undefined
}

function userIdOf(event: ReaderRequestEvent): string | null {
  const user = (event.locals as { user?: { id?: unknown } | null } | undefined)?.user
  return user && typeof user.id === 'string' && user.id !== '' ? user.id : null
}

export function readerLocaleHost(reads: ReaderLocaleReads): ReaderLocaleHost {
  const company = async (): Promise<Locale> => (await reads.company()) ?? 'en'
  return {
    request: async (event) => {
      const cookie = languageCookie(event.request)
      const userId = userIdOf(event)
      if (userId === null) return cookie !== undefined ? normalizeUiLocale(cookie) : company()
      if (await reads.isDemoGuest(userId)) return demoGuestUiLocale(cookie, await reads.company())
      return reads.member(userId)
    },
    principal: async (principal) => (principal.kind === 'human' ? reads.member(principal.id) : company()),
    person: (personId) => reads.member(personId),
    company,
  }
}

/** The live reads (imported when first called, like the other SDK services). */
export const liveReaderLocaleReads: ReaderLocaleReads = {
  member: async (userId) => (await import('$lib/server/members/language-db')).memberUiLocale(userId),
  company: async () => (await import('$lib/server/members/language-db')).dbLanguageStore.getCompany(),
  isDemoGuest: async (userId) => (await import('$lib/server/demo/guest-access-db')).isActiveDemoGuestUser(userId),
}
