import { describe, expect, it, vi } from 'vitest'
import { factsFromAnswer, learnFactsPrompt, MAX_FACTS } from './learn-facts'

describe('factsFromAnswer', () => {
  const message = 'Kannst du einen Transporter finden?\nMeine Schwester Lena zieht am Freitag nach Lübeck.'

  it('keeps one fact per entry, whatever the line breaks in its words', () => {
    const facts = [
      { fact: 'Die Schwester der Person heißt Lena.', words: 'Meine Schwester Lena' },
      { fact: 'Lena zieht am 08.05.2026 nach Lübeck.', words: 'finden? Meine Schwester Lena zieht am Freitag nach Lübeck' },
    ]
    expect(factsFromAnswer({ facts }, message)).toEqual(facts.map((f) => f.fact))
  })

  it('drops a fact whose words are not in the message, and a repeated one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const lena = { fact: 'Lena zieht um.', words: 'Lena zieht' }
    expect(factsFromAnswer({ facts: [lena, lena, { fact: 'Lena ist unzuverlässig.', words: 'Lena sagt immer ab' }] }, message)).toEqual(['Lena zieht um.'])
    // The log says how many, never what.
    expect(warn.mock.calls.flat().join(' ')).not.toContain('Lena')
    warn.mockRestore()
  })

  it('is bounded, takes an empty list, and fails loud on anything else', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ fact: `Fakt ${i}`, words: 'Lena' }))
    expect(factsFromAnswer({ facts: many }, message)).toHaveLength(MAX_FACTS)
    expect(factsFromAnswer({ facts: [] }, message)).toEqual([])
    expect(() => factsFromAnswer({ note: 'x' }, message)).toThrow()
  })
})

describe('learnFactsPrompt', () => {
  it('gives the weekday and date the message was sent in the person’s time zone, to resolve "next Friday"', () => {
    const prompt = learnFactsPrompt({ userId: 'u', text: 'next Friday', sentAt: new Date('2026-05-01T22:30:00Z'), timeZone: 'Europe/Berlin' })
    expect(prompt).toContain('Saturday')
    expect(prompt).toContain('2 May 2026')
    expect(prompt).toContain('Europe/Berlin')
  })
})
