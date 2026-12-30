import { describe, expect, it } from 'vitest'
import type { ComposeFact, ComposeKind } from '../../decision-kinds'
import { COMPOSE_KINDS } from '../../decision-kinds'
import { owlLibrary } from '../templates/owl/library'
import { hasHeadline, isFooterSection, optionalParts, ownSections, planEmail, type ComposeSection } from './compose-plan'

const studio: ComposeSection[] = owlLibrary({}).sections
const part = (key: string, html: string): ComposeSection => ({ key, name: key, description: '', html, group: 'brand' })
const cell = (inner: string) => `<table><tbody><tr><td style="padding:8px 32px;">${inner}</td></tr></tbody></table>`
const brandParts = [
  part('brand-logo', cell('<img src="/logo.png" alt="Logo">')),
  part('brand-headline', cell('<h1 data-owl-slot="headline">Hello</h1>')),
  part('brand-text', cell('<p data-owl-slot="text">Text</p>')),
  part('brand-catch', cell('<p data-owl-slot="text">The catch</p>')),
  part('brand-button', cell('<a href="https://x.de" data-owl-slot="link" data-owl-slot-type="url">Go</a>')),
  part('brand-footer', cell('<a href="{{ unsubscribe_url }}">Abmelden</a>')),
]
const layout = brandParts.map((p) => p.key)
const plan = (kind: ComposeKind, facts: ComposeFact[], o: { pictures?: number; own?: string; parts?: string[]; brand?: boolean } = {}) =>
  planEmail(o.brand ? [...brandParts, ...studio] : studio, o.brand ? layout : [], { kind, facts: new Set(facts), pictures: o.pictures ?? 0, own: o.own ?? null, parts: new Set(o.parts ?? []) })
const keys = (...a: Parameters<typeof plan>) => plan(...a).map((s) => s.key)
const ALL: ComposeFact[] = ['points', 'date', 'quote', 'numbers', 'sender', 'action']

describe('the order of an email the AI builds', () => {
  it('starts with the logo, has at most one headline, says each thing once and ends with one footer, whatever is asked', () => {
    for (const brand of [false, true])
      for (const kind of COMPOSE_KINDS)
        for (let bits = 0; bits < 2 ** ALL.length; bits++)
          for (const pictures of [0, 1, 2, 4]) {
            const email = plan(kind, ALL.filter((_, i) => bits & (1 << i)), { pictures, brand })
            expect(email[0]!.key).toBe(brand ? 'brand-logo' : 'masthead')
            expect(email.filter(isFooterSection)).toEqual([email.at(-1)])
            expect(email.filter(hasHeadline).length).toBe(!brand && kind === 'letter' ? 0 : 1)
            expect(new Set(email.map((s) => s.key)).size).toBe(email.length)
          }
  })

  it('never shows what nobody stated', () => {
    for (const kind of COMPOSE_KINDS) for (const key of ['quote', 'numbers', 'event', 'sign-off', 'button', 'steps']) expect(keys(kind, [])).not.toContain(key)
    expect(keys('news', ['quote', 'numbers', 'action'])).toEqual(['masthead', 'opener-colour', 'body-text', 'numbers', 'quote', 'button', 'footer'])
  })

  it('lays out each kind', () => {
    expect(keys('news', ['points', 'action'])).toEqual(['masthead', 'opener', 'steps', 'footer'])
    expect(keys('newsletter', ['points', 'action'], { pictures: 4 })).toEqual(['masthead', 'opener-picture', 'articles', 'button', 'footer'])
    expect(keys('invitation', ['date', 'action', 'sender'])).toEqual(['masthead', 'opener-colour', 'body-text', 'event', 'sign-off', 'footer'])
    expect(keys('offer', ['action'])).toEqual(['masthead', 'opener', 'body-text', 'offer', 'footer'])
    expect(keys('letter', ['sender'])).toEqual(['masthead', 'body-text', 'sign-off', 'footer'])
  })

  it('is the brand’s own layout when it has one, a part of it only where there is something to say', () => {
    expect(optionalParts(brandParts, layout).map((s) => s.key)).toEqual(['brand-catch'])
    expect(keys('news', ['action'], { brand: true })).toEqual(['brand-logo', 'brand-headline', 'brand-text', 'brand-button', 'brand-footer'])
    expect(keys('news', ['points'], { brand: true, parts: ['brand-catch'], pictures: 1 })).toEqual(['brand-logo', 'brand-headline', 'wide-picture', 'brand-text', 'brand-catch', 'steps', 'brand-footer'])
  })

  it('offers the company’s own sections, but no second headline or footer, and uses a saved footer', () => {
    const saved: ComposeSection[] = [
      { key: 'hours', name: 'Hours', description: '', html: cell('<p>Open</p>') },
      { key: 'foot', name: 'Foot', description: '', html: cell('<a href="{{ unsubscribe_url }}">Bye</a>') },
    ]
    expect(ownSections([...saved, ...studio], []).map((s) => s.key)).toEqual(['hours'])
    expect(planEmail([...saved, ...studio], [], { kind: 'news', facts: new Set(), pictures: 0, own: 'hours', parts: new Set() }).map((s) => s.key)).toEqual(['masthead', 'opener-colour', 'body-text', 'hours', 'foot'])
  })
})
