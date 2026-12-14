import { describe, expect, it } from 'vitest'
import {
  BRAIN_IDENTIFIER_ENTITY_KIND,
  BRAIN_IDENTIFIER_KINDS,
  isFreeMailDomain,
  normalizeEmailAddress,
  parseBrainItemReport,
} from '../../../../../contracts/sdk/official/brain-intake'
import { normalizeDomain, organisationDomainOf } from '../../../../../contracts/sdk/official/hostname'
import { normalizeIdentifier } from './identifiers'

/** Entity identifiers (plan/phase-crm.md C0): the structural rules, no database. */
describe('entity identifier rules', () => {
  it('pins the kinds and which entity kind each keys', () => {
    expect(BRAIN_IDENTIFIER_KINDS).toEqual(['domain', 'email'])
    expect(BRAIN_IDENTIFIER_ENTITY_KIND).toEqual({ domain: 'organisation', email: 'person' })
  })

  it('an address: NFKC, trimmed, lower case; dots and +tags kept as written', () => {
    expect(normalizeEmailAddress('  Jane.Doe+CRM@Acme.COM ')).toBe('jane.doe+crm@acme.com')
    expect(normalizeEmailAddress('ＪＡＮＥ@acme.com')).toBe('jane@acme.com')
    expect(normalizeEmailAddress('jörg@müller.de')).toBe('jörg@müller.de')
    for (const bad of ['', 'jane', 'jane@', '@acme.com', 'jane@acme', 'ja ne@acme.com', 'a@b@acme.com', 'jane@acme.c0m.', `${'x'.repeat(320)}@acme.com`])
      expect(() => normalizeEmailAddress(bad), bad).toThrow(/not an email address/)
  })

  it('a domain: the registrable domain of a domain, host, URL or address (public suffix list)', () => {
    expect(normalizeDomain('acme.com')).toBe('acme.com')
    expect(normalizeDomain('  WWW.Acme.com. ')).toBe('acme.com')
    expect(normalizeDomain('https://www.acme.co.uk/about?x=1#top')).toBe('acme.co.uk')
    expect(normalizeDomain('http://shop.acme.de:8080')).toBe('acme.de')
    expect(normalizeDomain('jane@mail.acme.com')).toBe('acme.com')
    expect(normalizeDomain('acme.github.io')).toBe('acme.github.io')
    expect(normalizeDomain('müller.de')).toBe('xn--mller-kva.de')
    for (const bad of ['', 'acme', 'co.uk', '127.0.0.1', 'not a domain', 'https://'])
      expect(() => normalizeDomain(bad), bad).toThrow(/not a domain/)
  })

  it('free-mail domains (a fixed list, data) are never an organisation’s', () => {
    for (const d of ['gmail.com', 'googlemail.com', 'outlook.com', 'outlook.de', 'hotmail.co.uk', 'gmx.de', 'gmx.net', 'web.de', 'icloud.com', 'yahoo.com', 'yahoo.de', 'yahoo.co.jp', 'proton.me', 't-online.de'])
      expect(isFreeMailDomain(d), d).toBe(true)
    for (const d of ['acme.com', 'google.com', 'microsoft.com', 'eigenenterprise.app', 'gmxs.de'])
      expect(isFreeMailDomain(d), d).toBe(false)
    expect(organisationDomainOf('jane@googlemail.com')).toBeNull()
    expect(organisationDomainOf('jane@mail.yahoo.co.uk')).toBeNull()
    expect(organisationDomainOf('jane@sales.acme.com')).toBe('acme.com')
  })

  it('normalizeIdentifier: the stored form; a free-mail domain is refused loud', () => {
    expect(normalizeIdentifier('email', ' Jane@Acme.com')).toBe('jane@acme.com')
    expect(normalizeIdentifier('domain', 'https://www.acme.com/')).toBe('acme.com')
    expect(() => normalizeIdentifier('domain', 'gmail.com')).toThrow(/free-mail domain/)
    expect(() => normalizeIdentifier('domain', 'jane@web.de')).toThrow(/free-mail domain/)
  })

  it('the intake takes structured address hints, and refuses a malformed one at the door', () => {
    const item = (addresses: unknown) => ({
      op: 'upsert',
      item: {
        sourceModule: 'email',
        sourceKind: 'thread',
        sourceId: 't1',
        version: 1,
        ownerUserId: 'u1',
        audience: { kind: 'owner' },
        title: 'Re: offer',
        text: '…',
        occurredAt: new Date('2026-12-14T09:00:00Z'),
        ref: '/m/email/t1',
        entityHints: { addresses },
      },
    })
    const ok = parseBrainItemReport(item([{ address: 'jane@acme.com', name: 'Jane Doe' }, { address: 'news@shop.example' }]))
    expect(ok.op === 'upsert' && ok.item.entityHints?.addresses).toEqual([{ address: 'jane@acme.com', name: 'Jane Doe' }, { address: 'news@shop.example' }])
    expect(() => parseBrainItemReport(item([{ address: 'jane at acme' }]))).toThrow()
    expect(() => parseBrainItemReport(item([{ address: 'jane@acme.com', role: 'to' }]))).toThrow()
  })
})
