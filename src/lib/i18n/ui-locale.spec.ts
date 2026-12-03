import { describe, expect, it } from 'vitest'
import { localeToAdopt, normalizeUiLocale } from './ui-locale'

describe('normalizeUiLocale', () => {
  it('keeps a known locale and maps anything else to English', () => {
    expect(normalizeUiLocale(' DE ')).toBe('de')
    expect(normalizeUiLocale('fr')).toBe('en')
  })
})

describe('localeToAdopt', () => {
  it('is null when nobody is signed in (no preference)', () => {
    expect(localeToAdopt('en', null)).toBeNull()
  })

  it('is null when the page was rendered in the preferred language', () => {
    expect(localeToAdopt('de', 'de')).toBeNull()
  })

  // First load on a new device or right after the company default changed:
  // the server rendered English, the layout load set the cookie to German.
  it('names the preferred language when the page was rendered in another one', () => {
    expect(localeToAdopt('en', 'de')).toBe('de')
    expect(localeToAdopt('de', 'en')).toBe('en')
  })
})
