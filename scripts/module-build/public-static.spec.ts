// plan/phase-support.md §7: release.json's `public` and the build's copy of its static files.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { copyPublicStatic } from './build.mjs'
import { officialRelease, readOfficialRelease } from './official-modules.mjs'

const base = { id: 'support', version: '1.0.0', coreApi: '^1', mounts: [] }

describe('release.json public', () => {
  it('accepts public.static and keeps it', () => {
    expect(officialRelease.parse({ ...base, public: { static: ['widget.js'] } }).public).toEqual({ static: ['widget.js'] })
  })
  it('refuses unknown keys and bad file names', () => {
    expect(() => officialRelease.parse({ ...base, public: { static: ['widget.js'], extra: 1 } })).toThrow()
    expect(() => officialRelease.parse({ ...base, public: { static: ['../x.js'] } })).toThrow()
  })
  it('reads from disk when the folder is the id', () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'rel-')), 'support')
    mkdirSync(dir)
    writeFileSync(path.join(dir, 'release.json'), JSON.stringify({ ...base, public: { static: ['widget.js'] } }))
    expect(readOfficialRelease(dir).public).toEqual({ static: ['widget.js'] })
  })
})

describe('copyPublicStatic', () => {
  const repo = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mod-'))
    mkdirSync(path.join(dir, 'client'))
    writeFileSync(path.join(dir, 'client', 'widget.js'), 'console.log("w")')
    return dir
  }
  it('copies each listed file into the bundle client/ (creating it when Vite made none)', () => {
    const dir = repo()
    const out = mkdtempSync(path.join(tmpdir(), 'out-'))
    copyPublicStatic(dir, out, ['widget.js'])
    expect(readFileSync(path.join(out, 'client', 'widget.js'), 'utf8')).toBe('console.log("w")')
  })
  it('fails loud on a listed file that does not exist', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'out-'))
    expect(() => copyPublicStatic(repo(), out, ['missing.js'])).toThrow(/public\.static lists "missing\.js"/)
    expect(existsSync(path.join(out, 'client', 'missing.js'))).toBe(false)
  })
  it('fails loud instead of overwriting a file Vite built under the same name', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'out-'))
    mkdirSync(path.join(out, 'client'))
    writeFileSync(path.join(out, 'client', 'widget.js'), 'built')
    expect(() => copyPublicStatic(repo(), out, ['widget.js'])).toThrow(/collides/)
    expect(readFileSync(path.join(out, 'client', 'widget.js'), 'utf8')).toBe('built')
  })
})
