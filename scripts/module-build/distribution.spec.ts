import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { updateDistribution } from './build.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const DIST = path.join(REPO, 'node_modules/.cache/module-build-distribution-spec', String(process.pid))
const read = () => JSON.parse(readFileSync(path.join(DIST, 'DISTRIBUTION.json'), 'utf8'))

beforeEach(() => {
  mkdirSync(DIST, { recursive: true })
  // A leftover build in the dist root names a newer version than the source tree has.
  writeFileSync(path.join(DIST, 'DISTRIBUTION.json'), JSON.stringify({ modules: { contacts: '1.0.1', hello: '0.1.0' } }))
})
afterEach(() => rmSync(DIST, { recursive: true, force: true }))

describe('DISTRIBUTION.json', () => {
  it('a single build names the newest version built (a later release keeps an earlier one installable)', () => {
    updateDistribution(DIST, 'contacts', '1.0.0')
    expect(read().modules.contacts).toBe('1.0.1')
    updateDistribution(DIST, 'contacts', '1.2.0')
    expect(read().modules.contacts).toBe('1.2.0')
  })

  it('a pinned build (--all, the source tree) names exactly the source version, whatever was left on disk', () => {
    updateDistribution(DIST, 'contacts', '1.0.0', { pin: true })
    expect(read().modules).toEqual({ contacts: '1.0.0', hello: '0.1.0' })
  })
})
