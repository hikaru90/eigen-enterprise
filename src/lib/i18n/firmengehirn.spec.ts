import { describe, expect, it } from 'vitest'
import de from '../../../messages/de.json'

/**
 * The company brain is "das Firmengehirn" in German (owner wish, 2026-12-04): never "Brain",
 * "die Brain", "Company Brain", "Firmen-Gehirn" or a bare "Gehirn".
 */
describe('German names the company brain "das Firmengehirn"', () => {
  const entries = Object.entries(de as Record<string, string>).filter(([k]) => k !== '$schema')
  it.each([/\bBrain\b/, /Firmen-Gehirn/, /(?<![Ff]irmen)[Gg]ehirn/, /Filmgehirn/])(
    'no German string matches %s',
    (re) => {
      expect(entries.filter(([, v]) => re.test(v)).map(([k]) => k)).toEqual([])
    },
  )
  it('the brain pages read grammatically', () => {
    const d = de as Record<string, string>
    expect(d.memory_tab_knows).toBe('Was das Firmengehirn weiß')
    expect(d.memory_intake_title).toBe('Was das Firmengehirn aufgenommen hat')
    expect(d.brain_title).toBe('Firmengehirn')
  })
})
