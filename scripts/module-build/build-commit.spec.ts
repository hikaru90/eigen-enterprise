import { describe, expect, it } from 'vitest'
import { buildCommit } from './build.mjs'

const SHA = 'a'.repeat(40)
const noGit = () => {
  throw new Error('fatal: not a git repository')
}

describe('buildCommit (module.json commit; the release container has no .git)', () => {
  it('takes EE_BUILD_COMMIT when given', () => {
    expect(buildCommit({ EE_BUILD_COMMIT: SHA }, noGit)).toBe(SHA)
  })
  it('refuses an EE_BUILD_COMMIT that is not a 40-hex commit', () => {
    expect(() => buildCommit({ EE_BUILD_COMMIT: 'HEAD' }, noGit)).toThrow(/40-hex/)
  })
  it('otherwise reads the repo HEAD', () => {
    expect(buildCommit({}, () => SHA)).toBe(SHA)
  })
  it('fails loud with neither (never a made-up commit)', () => {
    expect(() => buildCommit({}, noGit)).toThrow(/EE_BUILD_COMMIT/)
  })
})
