import type { Locale } from '$lib/paraglide/runtime'
import { isStoredFact, wordStored } from '$lib/i18n/stored-fact'

/**
 * The language a tool caller reads in: the member's UI language (their choice, else the company's,
 * else English). Agents and the CLI act as a person, so their principal id is that person's.
 */
export async function memberReaderLocale(principalId: string): Promise<Locale> {
  return (await import('$lib/server/members/language-db')).memberUiLocale(principalId)
}

const hasFact = (f: unknown) => isStoredFact(f) || (Array.isArray(f) && f.length > 0 && f.every(isStoredFact))

/**
 * A stored row's text for a tool caller: its fact worded in the caller's language, else the stored
 * text. The language is only looked up when there is a fact to word.
 */
export async function wordStoredFor(principalId: string, storedFact: unknown, storedText: string | null): Promise<string | null> {
  if (!hasFact(storedFact)) return storedText
  return wordStored(storedFact, storedText, await memberReaderLocale(principalId))
}
