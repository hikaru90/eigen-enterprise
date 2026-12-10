import { describe, expect, it } from 'vitest'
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
})
