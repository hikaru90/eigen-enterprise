import { describe, expect, it } from 'vitest'
import type { BrandEmail } from '../../design/brand-email'
import { APP_DEFAULT_TOKENS } from '../brand'
import { layoutSections, newOwlDoc, offeredGrounds, owlLibrary, stampOwlTokens } from './library'
import { designedSections, EMAIL_LAYOUT_KEYS, LOGO_PLACEHOLDER } from './sections'
import { NEW_EMAIL_SECTION_KEYS, STARTERS, starterByKey } from './starters'

const tokens = { ...APP_DEFAULT_TOKENS, primary: '#c45c26', primaryForeground: '#ffffff', surface: '#fafafa', background: '#eeeeee' }

describe('the Owl library in the brand', () => {
  it('writes the brand tokens into the section literals and keeps the token references', () => {
    const cta = stampOwlTokens(starterByKey('cta-button')!.html, tokens, 'section')
    expect(cta).toContain('background-color:#c45c26')
    expect(cta).not.toContain('#0A2540')
    expect(cta).toContain('data-owl-token="background-color:primary;color:primaryForeground;border-radius:radius"')
  })

  it('moves the shell backdrop and canvas to the brand, gradient pins and bgcolor included', () => {
    const shell = stampOwlTokens(starterByKey('base-layout')!.html, tokens, 'shell')
    expect(shell).toContain('background-color:#eeeeee')
    expect(shell).toContain('linear-gradient(#eeeeee,#eeeeee)')
    expect(shell).toContain('bgcolor="#fafafa"')
    expect(shell).not.toContain('#F5F5F5')
    expect(shell).toContain('<!--owl:sections-->')
  })

  it('leaves {{ variables }} exactly as written (quotes in attributes included)', () => {
    const footer = stampOwlTokens(starterByKey('footer-legal')!.html, tokens, 'section')
    expect(footer).toContain('href="{{ unsubscribe_url }}"')
    expect(footer).toContain('{{ brand.companyName | "Company" }}')
    const link = stampOwlTokens('<a href="{{ link | "https://x.io" }}" data-owl-token="color:primary" style="color:#000;">x</a>', tokens, 'section')
    expect(link).toContain('href="{{ link | "https://x.io" }}"')
    expect(link).toContain('color:#c45c26')
  })

  it('lists every section, and a new email starts with the base layout and the starter sections', () => {
    const lib = owlLibrary(tokens)
    expect(lib.shell.key).toBe('base-layout')
    expect(lib.sections.map((s) => s.key)).toEqual([...designedSections(), ...STARTERS.filter((s) => s.role === 'section')].map((s) => s.key))
    expect(new Set(lib.sections.map((s) => s.key)).size).toBe(lib.sections.length)
    const doc = newOwlDoc(tokens)
    expect(doc.sections.map((s) => s.key)).toEqual([...NEW_EMAIL_SECTION_KEYS])
    expect(new Set(doc.sections.map((s) => s.id)).size).toBe(doc.sections.length)
    expect(doc.sections.at(-1)!.html).toContain('{{ unsubscribe_url }}')
  })

  it('puts the studio’s sections on the left edge of the brand’s own parts', () => {
    const part = { key: 'brand-text', name: 'Text', role: 'section' as const, description: '', html: '<table><tbody><tr><td style="padding:8px 32px;"><p>Hi</p></td></tr></tbody></table>' }
    const brand: BrandEmail = { name: 'Ours', sections: [part], start: [part], cardRadius: null, rules: { always: [], never: [] }, voice: null, reservedColors: [] }
    const steps = (b: BrandEmail | null) => owlLibrary(APP_DEFAULT_TOKENS, b).sections.find((x) => x.key === 'steps')!.html
    expect(steps(null)).toContain('padding:20px 40px;')
    expect(steps(brand)).toContain('padding:20px 32px;')
  })

  it('lets the words of a brand footer’s unsubscribe link be typed, the link itself stays', () => {
    const foot = { key: 'brand-foot', name: 'Footer', role: 'section' as const, description: '', html: '<table><tbody><tr><td><p><a href="{{ unsubscribe_url }}" style="color:#5C5C5C;">Abmelden</a></p></td></tr></tbody></table>' }
    const brand: BrandEmail = { name: 'Ours', sections: [foot], start: [foot], cardRadius: null, rules: { always: [], never: [] }, voice: null, reservedColors: [] }
    const html = owlLibrary(APP_DEFAULT_TOKENS, brand).sections[0]!.html
    expect(html).toContain('href="{{ unsubscribe_url }}"')
    expect(html).toMatch(/<span[^>]*data-owl-slot="unsubscribe"[^>]*>Abmelden<\/span><\/a>/)
  })

  it('makes every layout of sections the library has, in the brand, ending with the way out', () => {
    for (const layout of EMAIL_LAYOUT_KEYS) {
      const doc = newOwlDoc(tokens, null, { layout })
      expect(doc.sections.map((s) => s.key)).toEqual(layoutSections(owlLibrary(tokens), layout).map((s) => s.key))
      expect(doc.sections.at(-1)!.html).toContain('{{ unsubscribe_url }}')
    }
    expect(newOwlDoc(tokens, null, { layout: 'invitation' }).sections[1]!.html).toContain('background-color:#c45c26')
  })

  it('shows the company’s logo, and without one its name instead of a stand-in', () => {
    const top = (logo: Parameters<typeof owlLibrary>[2]) => owlLibrary(tokens, null, logo).sections.find((s) => s.key === 'masthead')!.html
    expect(top({ path: '/api/mail/assets/x', name: 'Acme "A"' })).toContain('src="/api/mail/assets/x" alt="Acme &quot;A&quot;"')
    const named = top({ path: null, name: 'Smith & Co' })
    expect(named).toContain('>Smith &amp; Co</h2>')
    expect(named).not.toContain('<img')
    expect(top(null)).toContain(LOGO_PLACEHOLDER)
  })

  describe('with a design system for emails', () => {
    const title = { key: 'brand-title', name: 'Title', role: 'section' as const, description: 'The one title', html: '<table role="presentation"><tbody><tr><td data-owl-token="color:primary" style="color:#000000;">Hello</td></tr></tbody></table>' }
    const brand: BrandEmail = { name: 'Ours', sections: [title], start: [title], cardRadius: 28, reservedColors: [], rules: { always: [], never: [] }, voice: null }

    it('puts its sections first, in the brand and marked as sections of their own', () => {
      const lib = owlLibrary(tokens, brand)
      expect(lib.sections[0]).toMatchObject({ key: 'brand-title', name: 'Title' })
      expect(lib.sections[0]!.html).toContain('data-owl-component="brand-title"')
      expect(lib.sections[0]!.html).toContain('color:#c45c26')
      expect(lib.sections[0]!.html).toContain('text-align:left')
      expect(lib.sections).toHaveLength(designedSections().length + STARTERS.filter((s) => s.role === 'section').length + 1)
    })

    it('starts a new email from its layout, on a card with its corners', () => {
      const doc = newOwlDoc(tokens, brand)
      expect(doc.sections.map((s) => [s.key, s.label])).toEqual([['brand-title', 'Title']])
      expect(doc.shell.match(/border-radius:28px/g)).toHaveLength(2)
      expect(doc.shell).toContain('<!--owl:sections-->')
    })

    it('does not offer a colour it keeps for one use as a background', () => {
      const accent = { ...tokens, accent: '#ffc800' }
      expect(offeredGrounds(accent, brand)).toEqual(['surface', 'muted', 'primary', 'accent'])
      expect(offeredGrounds(accent, { ...brand, reservedColors: ['#FFC800'] })).toEqual(['surface', 'muted', 'primary'])
    })

    it('starts from a layout of the library when one is asked for, or from its own by name', () => {
      expect(newOwlDoc(tokens, brand, { layout: 'empty' }).sections.map((s) => s.key)).toEqual(['masthead', 'footer'])
      expect(newOwlDoc(tokens, brand, { layout: 'brand' }).sections.map((s) => s.key)).toEqual(['brand-title'])
      expect(() => newOwlDoc(tokens, { ...brand, start: [] }, { layout: 'brand' })).toThrow(/no email layout/)
    })

    it('keeps the starter sections when it has no email layout', () => {
      expect(newOwlDoc(tokens, { ...brand, start: [] }).sections.map((s) => s.key)).toEqual([...NEW_EMAIL_SECTION_KEYS])
    })
  })
})
