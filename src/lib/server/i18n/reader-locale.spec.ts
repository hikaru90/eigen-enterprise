import { describe, expect, it } from 'vitest'
import type { Locale } from '$lib/paraglide/runtime'
import { languageCookie, readerLocaleHost, type ReaderLocaleReads } from './reader-locale'

const reads = (o: { members?: Record<string, Locale>; company?: Locale | null; guest?: string } = {}): ReaderLocaleReads => ({
  member: async (id) => o.members?.[id] ?? o.company ?? 'en',
  company: async () => o.company ?? null,
  isDemoGuest: async (id) => id === o.guest,
})
const req = (cookie?: string) => new Request('https://os.example/m/domains', cookie ? { headers: { cookie } } : {})
const event = (userId: string | null, cookie?: string) => ({ request: req(cookie), locals: { user: userId ? { id: userId } : null } })

describe('readerLocaleHost (contracts/sdk/official/reader-locale.ts, coreApi 1.12.0)', () => {
  it('a signed-in member reads their own language, whatever the cookie says', async () => {
    const host = readerLocaleHost(reads({ members: { ana: 'de' }, company: 'en' }))
    expect(await host.request(event('ana', 'PARAGLIDE_LOCALE=en'))).toBe('de')
    expect(await host.request(event('ben'))).toBe('en')
  })

  it('the demo seat reads the visitor cookie, else the company language', async () => {
    const host = readerLocaleHost(reads({ members: { demo: 'en' }, company: 'de', guest: 'demo' }))
    expect(await host.request(event('demo', 'x=1; PARAGLIDE_LOCALE=en'))).toBe('en')
    expect(await host.request(event('demo'))).toBe('de')
  })

  it('a visitor without an account reads their cookie, else the company language, else English', async () => {
    expect(await readerLocaleHost(reads({ company: 'de' })).request(event(null, 'PARAGLIDE_LOCALE=en'))).toBe('en')
    expect(await readerLocaleHost(reads({ company: 'de' })).request({ request: req() })).toBe('de')
    expect(await readerLocaleHost(reads()).request(event(null))).toBe('en')
  })

  it("a tool's person caller reads their language; agents, co-workers and services the company's", async () => {
    const host = readerLocaleHost(reads({ members: { ana: 'de' }, company: 'en' }))
    expect(await host.principal({ id: 'ana', kind: 'human', roles: ['member'] })).toBe('de')
    expect(await host.principal({ id: 'ana', kind: 'human', roles: ['member'], via: 'brain' })).toBe('de')
    const de = readerLocaleHost(reads({ members: { ana: 'en' }, company: 'de' }))
    for (const kind of ['agent', 'coworker', 'service'] as const)
      expect(await de.principal({ id: 'ana', kind, roles: [] })).toBe('de')
    expect(await de.person('ana')).toBe('en')
    expect(await de.company()).toBe('de')
  })

  it('reads the language cookie among others', () => {
    expect(languageCookie(req('a=b; PARAGLIDE_LOCALE=de; c=d'))).toBe('de')
    expect(languageCookie(req('a=b'))).toBeUndefined()
    expect(languageCookie(req())).toBeUndefined()
  })
})
