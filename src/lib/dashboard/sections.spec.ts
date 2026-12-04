import { describe, expect, it } from 'vitest'
import { DASHBOARD_SECTIONS, moveSection, parseSectionPrefs, sectionLayout } from './sections'

describe('dashboard sections (wish 57d4249f)', () => {
  it('Company brain first, even over Needs you (owner wish), then the module sections in sidebar order', () => {
    expect(DASHBOARD_SECTIONS).toEqual(['brain', 'needs_you', 'recap', 'messages', 'coworkers', 'calls', 'today', 'email', 'drive'])
  })

  it('a saved choice parses; unknown ids are refused', () => {
    expect(parseSectionPrefs({ hidden: ['drive'], order: ['email', 'needs_you'] })).toEqual({
      ok: true,
      prefs: { hidden: ['drive'], order: ['email', 'needs_you'] },
    })
    expect(parseSectionPrefs({ hidden: ['nope'], order: [] })).toEqual({ ok: false, error: 'unknown dashboard section "nope"' })
    expect(parseSectionPrefs({ hidden: 'drive', order: [] }).ok).toBe(false)
    expect(parseSectionPrefs({ hidden: [], order: ['drive', 'drive'] })).toEqual({ ok: false, error: 'order names "drive" twice' })
  })

  it('the layout puts the saved order first, the rest in sidebar order, and marks hidden ones', () => {
    expect(sectionLayout({ hidden: ['drive'], order: ['email', 'needs_you'] })).toEqual([
      { id: 'email', hidden: false },
      { id: 'needs_you', hidden: false },
      { id: 'brain', hidden: false },
      { id: 'recap', hidden: false },
      { id: 'messages', hidden: false },
      { id: 'coworkers', hidden: false },
      { id: 'calls', hidden: false },
      { id: 'today', hidden: false },
      { id: 'drive', hidden: true },
    ])
  })

  it('moving a section up or down returns the full new order; at an edge it stays', () => {
    const prefs = { hidden: [], order: [] }
    expect(moveSection(prefs, 'recap', -1).slice(0, 3)).toEqual(['brain', 'recap', 'needs_you'])
    expect(moveSection(prefs, 'brain', -1)[0]).toBe('brain')
    expect(moveSection(prefs, 'drive', 1).at(-1)).toBe('drive')
  })

  it('a step skips sections the person does not see (module off)', () => {
    const order = moveSection({ hidden: [], order: [] }, 'email', -1, ['needs_you', 'messages', 'email'])
    expect(order.indexOf('email')).toBe(3)
    expect(order.indexOf('messages')).toBe(7)
  })
})
