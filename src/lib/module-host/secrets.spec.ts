import { describe, expect, it } from 'vitest'
import { moduleSecretSeal } from './secrets'

describe('module secrets (ctx.secrets)', () => {
  const seal = moduleSecretSeal('master-key-for-tests', 'search-console')

  it('seals so the plain value is not in the sealed string, and opens it back', () => {
    const sealed = seal.seal('bing-api-key', 'plain-api-key-123')
    expect(sealed).not.toContain('plain-api-key-123')
    expect(seal.open('bing-api-key', sealed)).toBe('plain-api-key-123')
  })

  it('binds a sealed value to its module and name', () => {
    const sealed = seal.seal('bing-api-key', 'k')
    expect(() => seal.open('other-name', sealed)).toThrow()
    expect(() => moduleSecretSeal('master-key-for-tests', 'other-module').open('bing-api-key', sealed)).toThrow()
    expect(() => moduleSecretSeal('another-master-key', 'search-console').open('bing-api-key', sealed)).toThrow()
  })

  it('fails loud without a master key, module id or name', () => {
    expect(() => moduleSecretSeal(undefined, 'm')).toThrow(/TENANT_MASTER_KEY/)
    expect(() => moduleSecretSeal(' ', 'm')).toThrow(/TENANT_MASTER_KEY/)
    expect(() => moduleSecretSeal('k', ' ')).toThrow(/module id/)
    expect(() => seal.seal(' ', 'v')).toThrow(/needs a name/)
  })
})
