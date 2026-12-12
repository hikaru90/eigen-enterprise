import { describe, expect, it } from 'vitest'
import {
  COWORKER_AVATAR_PRESET_IDS,
  COWORKER_AVATAR_PRESETS,
  avatarShaFromUrl,
  coworkerAvatarPresetUrl,
  isCoworkerAvatarPresetId,
  isCoworkerAvatarPresetUrl,
  presetIdFromAvatarUrl,
} from './avatar-presets'

describe('coworker abstract CI avatar presets', () => {
  // The SVG files are the core's (static/avatars/coworkers): src/lib/coworkers/avatar-preset-files.spec.ts
  // checks them. Here: the module's own preset list and URLs.
  it('declares all 8 presets, each at its static avatar URL', () => {
    expect(COWORKER_AVATAR_PRESETS).toHaveLength(8)
    expect(COWORKER_AVATAR_PRESETS.map((p) => p.id)).toEqual([...COWORKER_AVATAR_PRESET_IDS])
    for (const preset of COWORKER_AVATAR_PRESETS) expect(preset.url).toBe(`/avatars/coworkers/${preset.id}.svg`)
  })

  it('validates and round-trips preset ids, preset URLs, and uploaded avatar SHAs', () => {
    expect(isCoworkerAvatarPresetId('prism')).toBe(true)
    expect(isCoworkerAvatarPresetId('unknown')).toBe(false)
    expect(isCoworkerAvatarPresetId(null)).toBe(false)

    const url = coworkerAvatarPresetUrl('orbit')
    expect(url).toBe('/avatars/coworkers/orbit.svg')
    expect(isCoworkerAvatarPresetUrl(url)).toBe(true)
    expect(isCoworkerAvatarPresetUrl('/avatars/coworkers/nope.svg')).toBe(false)
    expect(isCoworkerAvatarPresetUrl('https://evil.example/orbit.svg')).toBe(false)

    expect(presetIdFromAvatarUrl(url)).toBe('orbit')
    expect(presetIdFromAvatarUrl('/avatars/coworkers/unknown.svg')).toBeNull()
    expect(presetIdFromAvatarUrl(null)).toBeNull()

    const sha = 'a'.repeat(64)
    expect(avatarShaFromUrl(`/api/people/avatar/${sha}`)).toBe(sha)
    expect(avatarShaFromUrl(url)).toBeNull()
    expect(avatarShaFromUrl('/api/people/avatar/not-a-sha')).toBeNull()
    expect(avatarShaFromUrl(null)).toBeNull()
  })
})
