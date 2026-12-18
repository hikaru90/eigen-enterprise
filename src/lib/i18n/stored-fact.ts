import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'

/**
 * What happened, stored as a fact — a message key plus its structured params (who, what, ids,
 * names) — and worded only when someone reads it, in the reader's language. The app used to
 * store a finished English sentence ("Anna shared Q3 plan.pdf"); a German reader then saw
 * English. Writers store a `StoredFact` (and still the English text, for older readers and the
 * compat column); readers call `wordFact` with their UI locale.
 *
 * The code IS a Paraglide message key, so `npm run lint:i18n` keeps every fact's German
 * complete. A row without a fact (written before facts existed and not convertible from data
 * still on the row) keeps showing its stored text.
 */

/** A param is a value, or a nested fact worded in the same language (a "last reason" inside a pause reason). */
export type FactParam = string | number | StoredFact
export type StoredFact = { code: string; params: Record<string, FactParam> }

type Messages = typeof m
type MessageKey = { [K in keyof Messages]: Messages[K] extends (...a: never[]) => string ? K : never }[keyof Messages]
type ParamsOf<K extends MessageKey> = Parameters<Messages[K]>[0] extends infer P
  ? P extends Record<string, unknown>
    ? { [N in keyof P]: P[N] | StoredFact }
    : Record<string, never>
  : never

/** A fact for message `code`; params are checked against the message's own. */
export function fact<K extends MessageKey>(code: K, ...params: keyof ParamsOf<K> extends never ? [] : [ParamsOf<K>]): StoredFact {
  return { code, params: (params[0] ?? {}) as Record<string, FactParam> }
}

/** True for a stored value shaped like a fact (rows read from JSON). */
export function isStoredFact(v: unknown): v is StoredFact {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const f = v as Record<string, unknown>
  return typeof f.code === 'string' && f.params !== null && typeof f.params === 'object' && !Array.isArray(f.params)
}

/** The fact worded in `locale`. An unknown code is a bug (a removed message key) and fails loud. */
export function wordFact(f: StoredFact, locale: Locale): string {
  const msg = (m as unknown as Record<string, ((p: Record<string, string | number>, o: { locale: Locale }) => string) | undefined>)[f.code]
  if (typeof msg !== 'function') throw new Error(`wordFact: no message ${f.code}`)
  const params = Object.fromEntries(Object.entries(f.params).map(([k, v]) => [k, isStoredFact(v) ? wordFact(v, locale) : v]))
  return msg(params, { locale })
}

/** Several facts worded as one paragraph (e.g. a domain's verification problems). */
export function wordFacts(fs: readonly StoredFact[], locale: Locale): string {
  return fs.map((f) => wordFact(f, locale)).join(' ')
}

/** A stored row's text for the reader: its fact worded when it has one, else the stored text. */
export function wordStored(storedFact: unknown, storedText: string | null, locale: Locale): string | null {
  if (Array.isArray(storedFact) && storedFact.length > 0 && storedFact.every(isStoredFact)) return wordFacts(storedFact, locale)
  if (isStoredFact(storedFact)) return wordFact(storedFact, locale)
  return storedText
}
