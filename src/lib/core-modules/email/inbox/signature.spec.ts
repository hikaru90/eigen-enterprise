import { describe, expect, it } from 'vitest'
import { composeSignature } from './signature'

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
