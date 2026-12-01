import { describe, expect, it } from 'vitest'
import { isApplePlatform, modKeyLabel } from './shortcut-keys'

/** Wish 16732ac7: ⌘K on a Mac, Ctrl+K (German: Strg+K) on Windows and Linux. */
describe('shortcut keys', () => {
  it('reads the platform from userAgentData first, then navigator.platform', () => {
    expect(isApplePlatform({ userAgentData: { platform: 'macOS' }, platform: '' })).toBe(true)
    expect(isApplePlatform({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })).toBe(
      false,
    )
    expect(isApplePlatform({ platform: 'MacIntel' })).toBe(true)
    expect(isApplePlatform({ platform: 'iPhone' })).toBe(true)
    expect(isApplePlatform({ platform: 'Win32' })).toBe(false)
    expect(isApplePlatform({ platform: 'Linux x86_64' })).toBe(false)
  })

  it('names the modifier: ⌘ on Apple, the localized Ctrl elsewhere', () => {
    expect(modKeyLabel(true, 'Strg')).toBe('⌘')
    expect(modKeyLabel(false, 'Strg')).toBe('Strg')
    expect(modKeyLabel(false, 'Ctrl')).toBe('Ctrl')
  })
})
