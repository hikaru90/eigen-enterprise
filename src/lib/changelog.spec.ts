import { describe, expect, it } from 'vitest'
import { APP_VERSION } from '$lib/app-version'
import { CHANGELOG, changesBetween, compareVersions, type ChangelogEntry } from './changelog'

describe('CHANGELOG (owner 2026-12-17: people see what an upgrade changed)', () => {
  it('has an entry for this release (add it in the release commit)', () => {
    const entry = CHANGELOG.find((e) => e.version === APP_VERSION)
    expect(entry, `src/lib/changelog.ts has no entry for ${APP_VERSION}`).toBeDefined()
    expect(entry!.changes.length).toBeGreaterThan(0)
  })

  it('is newest first, one entry per version, each dated and non-empty', () => {
    const versions = CHANGELOG.map((e) => e.version)
    expect(new Set(versions).size).toBe(versions.length)
    for (let i = 1; i < CHANGELOG.length; i++) expect(compareVersions(CHANGELOG[i - 1]!.version, CHANGELOG[i]!.version)).toBe(1)
    for (const e of CHANGELOG) {
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(e.changes.every((c) => c.trim().length > 0)).toBe(true)
    }
  })
})

describe('changesBetween', () => {
  const log: ChangelogEntry[] = [
    { version: '1.2.0', date: '2026-01-03', changes: ['c'] },
    { version: '1.1.0', date: '2026-01-02', changes: ['b'] },
    { version: '1.0.0', date: '2026-01-01', changes: ['a'] },
  ]

  it('lists every release after the old version up to the new one, newest first', () => {
    expect(changesBetween('1.0.0', '1.2.0', log).map((e) => e.version)).toEqual(['1.2.0', '1.1.0'])
  })

  it('only the new version when the old one is unknown', () => {
    expect(changesBetween(null, '1.1.0', log).map((e) => e.version)).toEqual(['1.1.0'])
  })

  it('nothing for a version without an entry', () => {
    expect(changesBetween(null, '0.9.0', log)).toEqual([])
  })

  it('fails loud on a version that is not x.y.z', () => {
    expect(() => compareVersions('1.0', '1.0.0')).toThrow(/x\.y\.z/)
  })
})
