import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { E2E_HARNESS_SENTINEL, e2eBuildMode } from '../../../../scripts/build-mode.mjs'

describe('e2eBuildMode', () => {
  it('unset → production, e2e → harness build, anything else throws', () => {
    expect(e2eBuildMode(undefined)).toBe(false)
    expect(e2eBuildMode('e2e')).toBe(true)
    expect(() => e2eBuildMode('')).toThrow(/EE_BUILD_MODE/)
    expect(() => e2eBuildMode('prod')).toThrow(/EE_BUILD_MODE/)
  })
})

describe('scripts/check-e2e-sentinel.sh (release guard)', () => {
  const script = path.resolve(import.meta.dirname, '../../../../scripts/check-e2e-sentinel.sh')
  const run = (dir: string) => {
    try {
      execFileSync('bash', [script, dir], { stdio: 'pipe' })
      return 0
    } catch (e) {
      return (e as { status: number }).status
    }
  }
  it('passes a build without the sentinel', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ee-sentinel-'))
    writeFileSync(path.join(dir, 'index.js'), 'export {}')
    expect(run(dir)).toBe(0)
  })
  it('fails a build that carries the sentinel anywhere', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ee-sentinel-'))
    mkdirSync(path.join(dir, 'server', 'chunks'), { recursive: true })
    writeFileSync(path.join(dir, 'server', 'chunks', 'x.js'), `const s = "${E2E_HARNESS_SENTINEL}"`)
    expect(run(dir)).toBe(1)
  })
  it('fails loud on a missing directory', () => {
    expect(run('/nonexistent/ee-build')).toBe(2)
  })
})
