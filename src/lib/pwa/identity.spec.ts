import { describe, expect, it } from 'vitest'
import { hasCompanyIcons, identityColors, identityTokens, parseIconVariant } from './identity'

describe('identityTokens', () => {
  it("is the company's monogram in the app's own colors: a brand style never reaches the app", () => {
    const t = identityTokens('kindred Digital Labs')
    expect(t).toMatchObject({
      name: 'kindred Digital Labs',
      initial: 'K',
      primary: '#000000',
      primaryForeground: '#ffffff',
      background: '#ffffff',
    })
    expect(t.version).toMatch(/^[0-9a-z]+$/)
  })

  it('is the product until the company has a name', () => {
    expect(identityTokens(null)).toMatchObject({ name: 'eigenEnterprise', initial: null })
  })

  it('takes the first character, not half of one', () => {
    expect(identityTokens('Ölwerk').initial).toBe('Ö')
    expect(identityTokens('𝔸lpha').initial).toBe('𝔸')
  })

  it('carries the company logo (by its sha256) when there is one, and a new logo gives a new version', () => {
    const sha = 'a'.repeat(64)
    expect(identityTokens('Acme').logo).toBeNull()
    expect(identityTokens('Acme', sha).logo).toBe(sha)
    expect(identityTokens('Acme', sha).version).not.toBe(identityTokens('Acme').version)
    expect(identityTokens('Acme', sha).version).not.toBe(identityTokens('Acme', 'b'.repeat(64)).version)
  })

  it('has its own icons once it has a logo or a name; the product icons before', () => {
    expect(hasCompanyIcons(identityTokens(null))).toBe(false)
    expect(hasCompanyIcons(identityTokens('Acme'))).toBe(true)
    expect(hasCompanyIcons(identityTokens(null, 'a'.repeat(64)))).toBe(true)
  })

  it('a new name gives a new version (installed icons refresh), the same one does not', () => {
    const v = identityTokens('Acme').version
    expect(identityTokens('Acme').version).toBe(v)
    expect(identityTokens('Acme Inc').version).not.toBe(v)
  })
})

describe('identityColors', () => {
  it("turns the app's colors into hex for icons and the manifest", () => {
    expect(identityColors(identityTokens('Acme'))).toEqual({ tile: '#000000', glyph: '#ffffff', background: '#ffffff' })
  })

  it('fails loudly on a color that is not one', () => {
    expect(() => identityColors({ ...identityTokens('Acme'), primary: 'var(--x)' })).toThrow(/--primary .*not a color/)
  })
})

describe('parseIconVariant', () => {
  it('knows the icons the manifest and the page link to', () => {
    expect(parseIconVariant('any-192.png')).toEqual({ kind: 'any', size: 192 })
    expect(parseIconVariant('any-512.png')).toEqual({ kind: 'any', size: 512 })
    expect(parseIconVariant('maskable-512.png')).toEqual({ kind: 'maskable', size: 512 })
    expect(parseIconVariant('apple-180.png')).toEqual({ kind: 'apple', size: 180 })
    expect(parseIconVariant('favicon-32.png')).toEqual({ kind: 'any', size: 32 })
  })

  it('refuses anything else', () => {
    expect(parseIconVariant('any-4096.png')).toBeNull()
    expect(parseIconVariant('../secrets')).toBeNull()
  })
})
