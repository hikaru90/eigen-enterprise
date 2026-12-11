import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coreApiVersion, vendorSdk } from './sdk-vendor.mjs'

const COMMIT = 'a'.repeat(40)
let tmp: string
let source: string
let target: string

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'sdk-vendor-'))
  source = path.join(tmp, 'sdk')
  target = path.join(tmp, 'mod')
  mkdirSync(path.join(source, 'ui'), { recursive: true })
  writeFileSync(path.join(source, 'module-runtime.ts'), 'export const a = 1\n')
  writeFileSync(path.join(source, 'module-sdk.spec.ts'), 'core test\n')
  writeFileSync(path.join(source, 'ui', 'button.ts'), 'export const b = 2\n')
  mkdirSync(target)
  writeFileSync(path.join(target, 'release.json'), '{}')
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('vendorSdk', () => {
  it('copies every file and subfolder except specs and records coreApi and commit', () => {
    const files = vendorSdk({ source, target, coreApi: '1.2.3', commit: COMMIT })
    expect(files).toEqual(['module-runtime.ts', 'ui/button.ts'])
    const dest = path.join(target, 'vendor/eigen-sdk')
    expect(readFileSync(path.join(dest, 'ui/button.ts'), 'utf8')).toBe('export const b = 2\n')
    expect(existsSync(path.join(dest, 'module-sdk.spec.ts'))).toBe(false)
    expect(readFileSync(path.join(dest, '.sdk-version'), 'utf8')).toBe('1.2.3\n')
    expect(readFileSync(path.join(dest, '.sdk-commit'), 'utf8')).toBe(`${COMMIT}\n`)
  })

  it('replaces the previous copy, so a file removed from the SDK disappears', () => {
    mkdirSync(path.join(target, 'vendor/eigen-sdk'), { recursive: true })
    writeFileSync(path.join(target, 'vendor/eigen-sdk/stale.ts'), 'old')
    vendorSdk({ source, target, coreApi: '1.0.0', commit: COMMIT })
    expect(existsSync(path.join(target, 'vendor/eigen-sdk/stale.ts'))).toBe(false)
  })

  it('accepts a company module (module.yaml)', () => {
    rmSync(path.join(target, 'release.json'))
    writeFileSync(path.join(target, 'module.yaml'), 'id: x\n')
    expect(() => vendorSdk({ source, target, coreApi: '1.0.0', commit: COMMIT })).not.toThrow()
  })

  it('fails loudly on a missing source', () => {
    expect(() => vendorSdk({ source: path.join(tmp, 'nope'), target, coreApi: '1.0.0', commit: COMMIT })).toThrow(/SDK source .* does not exist/)
  })

  it('fails loudly on a missing target', () => {
    expect(() => vendorSdk({ source, target: path.join(tmp, 'nope'), coreApi: '1.0.0', commit: COMMIT })).toThrow(/target .* does not exist/)
  })

  it('refuses a target that is not a module', () => {
    rmSync(path.join(target, 'release.json'))
    expect(() => vendorSdk({ source, target, coreApi: '1.0.0', commit: COMMIT })).toThrow(/is not a module/)
  })

  it('refuses a bad coreApi or commit', () => {
    expect(() => vendorSdk({ source, target, coreApi: '^1.0.0', commit: COMMIT })).toThrow(/coreApi/)
    expect(() => vendorSdk({ source, target, coreApi: '1.0.0', commit: 'HEAD' })).toThrow(/commit/)
  })
})

describe('coreApiVersion', () => {
  it('reads the core contract lock', () => {
    expect(coreApiVersion()).toMatch(/^\d+\.\d+\.\d+$/)
  })
})
