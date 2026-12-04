import { describe, expect, it } from 'vitest'
import {
  THEME_PREFERENCES,
  accountThemeAttribute,
  injectAccountTheme,
  parseThemePreference,
  resolveDark,
} from './theme'

describe('theme preference', () => {
  it('offers exactly Light, Dark and System, in that order', () => {
    expect(THEME_PREFERENCES.map((p) => p.value)).toEqual(['light', 'dark', 'system'])
    expect(THEME_PREFERENCES.map((p) => p.label)).toEqual(['Light', 'Dark', 'System'])
  })

  it('reads a stored light or dark choice as itself', () => {
    expect(parseThemePreference('light')).toBe('light')
    expect(parseThemePreference('dark')).toBe('dark')
    expect(parseThemePreference('system')).toBe('system')
  })

  it('reads nothing stored as System, as the pre-paint script in app.html does', () => {
    expect(parseThemePreference(null)).toBe('system')
  })

  it('reads an unknown stored value as System, as the pre-paint script does', () => {
    expect(parseThemePreference('sepia')).toBe('system')
  })

  it('resolves light and dark regardless of the OS, and System by the OS', () => {
    expect(resolveDark('light', true)).toBe(false)
    expect(resolveDark('dark', false)).toBe(true)
    expect(resolveDark('system', true)).toBe(true)
    expect(resolveDark('system', false)).toBe(false)
  })
})

describe('first paint follows the account (wish b8ee8878)', () => {
  it('renders the account choice into the html attribute the pre-paint script reads', () => {
    expect(accountThemeAttribute('dark')).toBe('dark')
    expect(accountThemeAttribute('light')).toBe('light')
    expect(accountThemeAttribute('system')).toBe('system')
  })

  it('renders nothing when the account never chose (the device keeps its own)', () => {
    expect(accountThemeAttribute(null)).toBe('')
    expect(accountThemeAttribute(undefined)).toBe('')
  })

  it('injects the attribute into the page shell', () => {
    expect(injectAccountTheme('<html data-account-theme="%ee.account-theme%">', 'dark')).toBe(
      '<html data-account-theme="dark">',
    )
    expect(injectAccountTheme('<html data-account-theme="%ee.account-theme%">', null)).toBe(
      '<html data-account-theme="">',
    )
  })
})
