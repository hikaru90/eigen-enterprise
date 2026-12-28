import { describe, expect, it } from 'vitest'
import { cleanSignature, composeSignature, placeSignature } from './signature'

describe('composeSignature', () => {
  it('lays out name, position · company and address under the delimiter', () => {
    expect(composeSignature({ name: 'Ana Muster', title: 'Head of Sales', company: 'Acme GmbH', email: 'ana@acme.example' })).toBe(
      '-- \nAna Muster\nHead of Sales · Acme GmbH\nana@acme.example',
    )
  })

  it('leaves out what is not known, never guesses', () => {
    expect(composeSignature({ name: 'Ana', title: null, company: 'Acme', email: null })).toBe('-- \nAna\nAcme')
    expect(composeSignature({ name: ' ', title: 'CTO', company: null, email: 'a@x.example' })).toBe('-- \nCTO\na@x.example')
    expect(composeSignature({ name: null, title: null, company: null, email: null })).toBe('')
  })
})

describe('cleanSignature', () => {
  it('drops a pasted delimiter line and the blank lines around the text, keeps the ones inside', () => {
    expect(cleanSignature('\r\n-- \r\nAna  \r\n\r\nAcme\r\n\r\n')).toBe('Ana\n\nAcme')
    expect(cleanSignature(' \n-- \n')).toBe('')
  })
})

describe('placeSignature', () => {
  const quoted = '\n\nOn Monday, Mara wrote:\n> Hi\n> \n> -- \n> Mara\n'

  it('stands at the end of new mail and above the quoted text of a reply', () => {
    expect(placeSignature('', { previous: null, next: 'Ana', quoted: '' })).toBe('\n\n-- \nAna')
    expect(placeSignature(quoted, { previous: null, next: 'Ana', quoted })).toBe(`\n\n-- \nAna${quoted}`)
    expect(placeSignature(`Hello Mara,${quoted}`, { previous: null, next: 'Ana', quoted })).toBe(`Hello Mara,\n\n-- \nAna${quoted}`)
    expect(placeSignature('Hello', { previous: null, next: null, quoted: '' })).toBe('Hello')
  })

  it('swaps the one it put there, and only that one', () => {
    expect(placeSignature('Hello\n\n-- \nAna', { previous: 'Ana', next: 'Sales', quoted: '' })).toBe('Hello\n\n-- \nSales')
    expect(placeSignature('Hello\n\n-- \nAna', { previous: 'Ana', next: null, quoted: '' })).toBe('Hello')
    // Edited, or taken out by the person: left alone unless they ask for it.
    expect(placeSignature('Hello\n\n-- \nAna L.', { previous: 'Ana', next: 'Sales', quoted: '' })).toBe('Hello\n\n-- \nAna L.')
    expect(placeSignature('Hello', { previous: 'Ana', next: 'Sales', quoted: '' })).toBe('Hello')
    expect(placeSignature('Hello', { previous: 'Ana', next: 'Sales', quoted: '', add: true })).toBe('Hello\n\n-- \nSales')
  })

  it('never touches a signature inside forwarded text', () => {
    const forwarded = '\n\n---------- Forwarded message ---------\n\nHi\n\n-- \nAna\n'
    expect(placeSignature(`See below${forwarded}`, { previous: 'Ana', next: 'Sales', quoted: forwarded })).toBe(`See below${forwarded}`)
  })
})
