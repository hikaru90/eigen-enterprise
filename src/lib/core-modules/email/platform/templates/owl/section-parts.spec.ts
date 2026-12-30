/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest'
import { APP_DEFAULT_TOKENS } from '../brand'
import { sectionGround, withGround } from './ground'
import { sectionParts, withSlotValues } from './section-parts'
import { designedSections } from './sections'

const section = `<table data-owl-id="w1"><tbody><tr><td data-owl-id="w2">
  <img data-owl-id="w3" data-owl-slot="picture" data-owl-slot-type="image" src="https://placehold.co/1x1" alt="Us">
  <p data-owl-id="w4" data-owl-slot="text" data-owl-slot-type="text">Example</p>
  <a data-owl-id="w5" data-owl-slot="button_link" data-owl-slot-type="url" href="https://example.com"><span data-owl-id="w6" data-owl-slot="button" data-owl-slot-type="text">Go</span></a>
  <a data-owl-id="w7" href="{{ unsubscribe_url }}">Unsubscribe</a>
  <div data-owl-id="w8" data-owl-slot="note" data-owl-slot-type="boolean" data-owl-slot-label="Note">n</div>
</td></tr></tbody></table>`
const values = { w3: '/api/mail/assets/a', w4: 'One\n\nTwo', w5: 'https://a.co', w6: 'Start **now**', w8: false }

describe('what a person changes about a section', () => {
  it('its pictures, its links with their words, the blocks it can hide', () => {
    expect(sectionParts(section, values)).toEqual({
      pictures: [{ owlId: 'w3', slot: true, src: '/api/mail/assets/a', alt: 'Us', logo: false }],
      links: [{ owlId: 'w5', slot: true, text: 'Start **now**', href: 'https://a.co' }],
      blocks: [{ owlId: 'w8', label: 'Note', shown: false }],
    })
  })

  it('kept for other emails, it has this email’s words', () => {
    const kept = withSlotValues(section, values)
    expect(kept).toContain('src="/api/mail/assets/a"')
    expect(kept).toContain('href="https://a.co"')
    expect(kept).toContain('<strong>now</strong>')
    expect(kept).toMatch(/<div data-owl-id="w4"[^>]*><p>One<\/p>\s*<p>Two<\/p>/)
    expect(kept).not.toContain('Example')
  })
})

describe('the ground of a section', () => {
  const tokens = { ...APP_DEFAULT_TOKENS, primary: '#102030', primaryForeground: '#fefefe', accent: '#ffc800', accentForeground: '#010101' }
  const note = designedSections().find((s) => s.key === 'note')!.html

  it('moves the box and its texts together, there and back', () => {
    expect(sectionGround(note)).toEqual({ ground: 'muted' })
    const dark = withGround(note, 'primary', tokens)
    expect(sectionGround(dark)).toEqual({ ground: 'primary' })
    expect(dark).toContain('bgcolor="#102030"')
    expect(dark).toContain('color:primaryForeground')
    const back = withGround(dark, 'muted', tokens)
    expect(back).toBe(withGround(note, 'muted', tokens))
  })

  it('turns a button round on the main colour, so it stays visible', () => {
    const offer = designedSections().find((s) => s.html.includes('owl-box') && s.html.includes('mso-padding-alt'))!.html
    expect(withGround(offer, 'primary', tokens)).toContain('background-color:surface')
    expect(withGround(offer, 'muted', tokens)).toContain('background-color:primary')
  })

  it('leaves a section without a box alone', () => {
    const text = designedSections().find((s) => s.key === 'body-text')!.html
    expect(sectionGround(text)).toBeNull()
    expect(withGround(text, 'primary', tokens)).toBe(text)
  })
})
