/**
 * A module's own strings (plan/phase-module-repos.md, "i18n"): every module ships its catalog in its
 * own code, one entry per language the app speaks; the core's catalog (messages/*.json) holds only
 * the core's. `defineMessages` checks the catalog when the module loads: every language present,
 * every language with the same keys — a missing string is a load failure, never an English stand-in.
 */

/** The languages of the app (project.inlang/settings.json); the host proves they match. */
export const LOCALES = ['en', 'de'] as const
export type Locale = (typeof LOCALES)[number]
export const BASE_LOCALE: Locale = 'en'

/** One string per key; `{name}` placeholders are filled from params. */
export type Catalog<K extends string> = Record<Locale, Record<K, string>>

export type Messages<K extends string> = {
  t(key: K, locale: Locale, params?: Record<string, string | number>): string
  keys: readonly K[]
}

export function defineMessages<K extends string>(moduleId: string, catalog: Catalog<K>): Messages<K> {
  const base = Object.keys(catalog[BASE_LOCALE] ?? {}).sort() as K[]
  if (base.length === 0) throw new Error(`module ${moduleId}: its message catalog has no ${BASE_LOCALE} strings`)
  for (const locale of LOCALES) {
    const strings = catalog[locale] as Record<string, unknown> | undefined
    if (!strings) throw new Error(`module ${moduleId}: its message catalog has no ${locale} strings`)
    const keys = Object.keys(strings).sort()
    const missing = base.filter((k) => !keys.includes(k))
    const extra = keys.filter((k) => !(base as string[]).includes(k))
    if (missing.length > 0 || extra.length > 0)
      throw new Error(
        `module ${moduleId}: its ${locale} strings differ from ${BASE_LOCALE}${missing.length ? ` (missing ${missing.join(', ')})` : ''}${extra.length ? ` (extra ${extra.join(', ')})` : ''}`,
      )
    for (const k of keys)
      if (typeof strings[k] !== 'string' || (strings[k] as string).trim() === '')
        throw new Error(`module ${moduleId}: its ${locale} string ${k} is empty`)
  }
  return {
    keys: base,
    t(key, locale, params) {
      const strings = catalog[locale] as Record<string, string> | undefined
      if (!strings) throw new Error(`module ${moduleId}: no strings in ${String(locale)}`)
      const text = strings[key]
      if (text === undefined) throw new Error(`module ${moduleId}: no string ${key} in ${locale}`)
      return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
        const value = params?.[name]
        if (value === undefined) throw new Error(`module ${moduleId}: string ${key} needs the parameter ${name}`)
        return String(value)
      })
    },
  }
}
