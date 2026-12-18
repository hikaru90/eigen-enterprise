import { describe, expect, it } from 'vitest'
import { fact, isStoredFact, wordFact, wordStored } from './stored-fact'

describe('stored facts', () => {
  it('stores a code + params and words it in the reader language', () => {
    const f = fact('hello_world', { name: 'Anna' })
    expect(f).toEqual({ code: 'hello_world', params: { name: 'Anna' } })
    expect(wordFact(f, 'en')).toBe('Hello, Anna from en!')
    expect(wordFact(f, 'de')).not.toBe(wordFact(f, 'en'))
  })

  it('words a nested fact in the same language', () => {
    const f = fact('hello_world', { name: fact('privacy_hidden_person') })
    expect(wordFact(f, 'en')).toBe('Hello, Hidden person from en!')
  })

  it('fails loud on a code that is no message', () => {
    expect(() => wordFact({ code: 'no_such_message_key', params: {} }, 'en')).toThrow(/no message/)
  })

  it('a row without a fact keeps its stored text', () => {
    expect(wordStored(null, 'Old English sentence', 'de')).toBe('Old English sentence')
    expect(wordStored({ code: 'hello_world', params: { name: 'A' } }, 'ignored', 'en')).toBe('Hello, A from en!')
    expect(isStoredFact({ code: 'x' })).toBe(false)
  })
})
