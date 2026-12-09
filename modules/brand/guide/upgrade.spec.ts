import { describe, expect, it } from 'vitest'
import { shownPlaceholder } from './placeholder'
import { emptyGuide } from './progress'
import { stepById, type Answer, type Field } from './steps'
import { upgradeAnswers } from './upgrade'

const field = (step: string, id: string): Field => stepById(step).fields.find((f) => f.id === id)!
const guideWith = (answers: Record<string, Answer>) => ({ ...emptyGuide('g'), answers })

describe('answers from the earlier guideline', () => {
  it('offers the one contribution of v0.5.72 as the first line of 1.1, and changes nothing else', () => {
    const before = { contribution: 'We build kitchens', what: 'Kitchens.', values: [{ name: 'Craft' }] }
    expect(upgradeAnswers(before)).toEqual({ ...before, contributions: ['We build kitchens'] })
    expect(before).not.toHaveProperty('contributions')
  })

  it('never writes over contributions the person already has', () => {
    expect(upgradeAnswers({ contribution: 'Old', contributions: ['New'] }).contributions).toEqual(['New'])
    expect(upgradeAnswers({ contribution: '  ' })).not.toHaveProperty('contributions')
  })
})

describe('placeholders on the page', () => {
  const what = field('golden', 'what')

  it('says what belongs in the field, and shows the example company only while asked to', () => {
    const g = guideWith({})
    expect(shownPlaceholder(g, what, 'trade', 'en', false)).toBe('what you make or do, in plain facts: how many, for whom, since when')
    expect(shownPlaceholder(g, what, 'trade', 'en', true)).toBe('We design and build kitchens from solid wood. Five people, one workshop, since 1987.')
    expect(shownPlaceholder(g, what, 'trade', 'de', true)).toBe('Wir planen und bauen Küchen aus Massivholz. Fünf Leute, eine Werkstatt, seit 1987.')
  })

  it('fills the first line of a list with the example of the chosen kind of company', () => {
    const contributions = field('golden', 'contributions')
    expect(shownPlaceholder(guideWith({}), contributions, 'software', 'en', false)).toBe('a verb for what you do for people, e.g. take the phone off the front desk')
  })
})
