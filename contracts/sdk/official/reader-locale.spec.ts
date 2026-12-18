import { afterEach, describe, expect, it } from 'vitest'
import { bindReaderLocaleHost, companyLocale, personLocale, READER_LOCALE_FORMAT, readerLocale, toolLocale } from './reader-locale'

const KEY = Symbol.for(READER_LOCALE_FORMAT)
afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[KEY]
})

describe('reader-locale (coreApi 1.12.0)', () => {
  it('fails loud when no host is bound (never English by default)', () => {
    delete (globalThis as Record<symbol, unknown>)[KEY]
    expect(() => readerLocale({ request: new Request('https://x.example') })).toThrow(/no reader-locale host/)
    expect(() => companyLocale()).toThrow(/no reader-locale host/)
  })

  it('asks the bound host', async () => {
    bindReaderLocaleHost({
      request: async () => 'de',
      principal: async (p) => (p.kind === 'human' ? 'de' : 'en'),
      person: async (id) => (id === 'ana' ? 'de' : 'en'),
      company: async () => 'en',
    })
    expect(await readerLocale({ request: new Request('https://x.example'), locals: {} })).toBe('de')
    expect(await toolLocale({ principal: { id: 'a', kind: 'human', roles: [] } })).toBe('de')
    expect(await toolLocale({ principal: { id: 'a', kind: 'agent', roles: [] } })).toBe('en')
    expect(await personLocale('ana')).toBe('de')
    expect(await companyLocale()).toBe('en')
  })
})

describe('bindTestReaderLocale (test-kernel)', () => {
  it('binds a fixed language, per person and for the company', async () => {
    const { bindTestReaderLocale } = await import('./test-kernel')
    bindTestReaderLocale('en', { people: { ana: 'de' }, company: 'de' })
    expect(await readerLocale({ request: new Request('https://x.example'), locals: { user: { id: 'ana' } } })).toBe('de')
    expect(await readerLocale({ request: new Request('https://x.example') })).toBe('en')
    expect(await toolLocale({ principal: { id: 'bot', kind: 'agent', roles: [] } })).toBe('de')
    expect(await personLocale('ben')).toBe('en')
  })
})
