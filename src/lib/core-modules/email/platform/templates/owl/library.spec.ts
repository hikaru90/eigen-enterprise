import { describe, expect, it } from 'vitest'
import type { BrandEmail } from '../../design/brand-email'
import { APP_DEFAULT_TOKENS } from '../brand'
import { newOwlDoc, owlLibrary, stampOwlTokens } from './library'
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
    expect(lib.sections.map((s) => s.key).sort()).toEqual(STARTERS.filter((s) => s.role === 'section').map((s) => s.key).sort())
    const doc = newOwlDoc(tokens)
    expect(doc.sections.map((s) => s.key)).toEqual([...NEW_EMAIL_SECTION_KEYS])
    expect(new Set(doc.sections.map((s) => s.id)).size).toBe(doc.sections.length)
    expect(doc.sections.at(-1)!.html).toContain('{{ unsubscribe_url }}')
  })

  describe('with a design system for emails', () => {
    const title = { key: 'brand-title', name: 'Title', role: 'section' as const, description: 'The one title', html: '<table role="presentation"><tbody><tr><td data-owl-token="color:primary" style="color:#000000;">Hello</td></tr></tbody></table>' }
    const brand: BrandEmail = { name: 'Ours', sections: [title], start: [title], cardRadius: 28, rules: { always: [], never: [] }, voice: null }

    it('puts its sections first, in the brand and marked as sections of their own', () => {
      const lib = owlLibrary(tokens, brand)
      expect(lib.sections[0]).toMatchObject({ key: 'brand-title', name: 'Title' })
      expect(lib.sections[0]!.html).toContain('data-owl-component="brand-title"')
      expect(lib.sections[0]!.html).toContain('color:#c45c26')
      expect(lib.sections[0]!.html).toContain('text-align:left')
      expect(lib.sections).toHaveLength(STARTERS.filter((s) => s.role === 'section').length + 1)
    })

    it('starts a new email from its layout, on a card with its corners', () => {
      const doc = newOwlDoc(tokens, brand)
      expect(doc.sections.map((s) => [s.key, s.label])).toEqual([['brand-title', 'Title']])
      expect(doc.shell.match(/border-radius:28px/g)).toHaveLength(2)
      expect(doc.shell).toContain('<!--owl:sections-->')
    })

    it('keeps the starter sections when it has no email layout', () => {
      expect(newOwlDoc(tokens, { ...brand, start: [] }).sections.map((s) => s.key)).toEqual([...NEW_EMAIL_SECTION_KEYS])
    })
  })
})
