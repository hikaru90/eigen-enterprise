import { locales, type Locale } from '$lib/paraglide/runtime'

export const UI_LOCALE_OPTIONS = [
  { value: 'en' as const, label: 'English' },
  { value: 'de' as const, label: 'Deutsch' },
] satisfies ReadonlyArray<{ value: Locale; label: string }>

const UI_LOCALE_VALUES = new Set<string>(UI_LOCALE_OPTIONS.map((option) => option.value))

export function normalizeUiLocale(value: string): Locale {
  const code = value.trim().toLowerCase()
  if (UI_LOCALE_VALUES.has(code) && (locales as readonly string[]).includes(code)) {
    return code as Locale
  }
  return 'en'
}

/**
 * The language the open page must switch to, or null. `rendered` is the
 * language the server rendered the page in (`<html lang>`); `preferred` is the
 * signed-in person's language (their own, else the company default). They
 * differ on the first load after the layout load set the language cookie (new
 * device, sign-in, company default changed): that page was rendered in the old
 * language and only a reload renders it in the preferred one.
 */
export function localeToAdopt(rendered: string, preferred: string | null): Locale | null {
  if (preferred === null) return null
  const want = normalizeUiLocale(preferred)
  return normalizeUiLocale(rendered) === want ? null : want
}
