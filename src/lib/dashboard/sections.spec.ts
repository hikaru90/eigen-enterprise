import { describe, expect, it } from 'vitest'
import { dashboardSectionHref, DASHBOARD_SECTIONS, DEFAULT_SECTION_WIDTH, moveSection, parseSectionPrefs, placeContributions, placeSection, SECTION_MODULE, sectionLayout, sectionWidth } from './sections'

describe('dashboard sections (wish 57d4249f)', () => {
  it('Company brain first, even over Needs you (owner wish), then the module sections in sidebar order', () => {
    expect(DASHBOARD_SECTIONS).toEqual(['brain', 'needs_you', 'recap', 'messages', 'coworkers', 'calls', 'today', 'email', 'drive', 'security'])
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
      { id: 'security', hidden: false },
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

  it('widths (wishes cf0d7b5d / 2508e9b0): optional, full/half/quarter only; brain defaults to full width', () => {
    expect(DEFAULT_SECTION_WIDTH.brain).toBe('full')
    expect(parseSectionPrefs({ hidden: [], order: [], widths: { drive: 'quarter' } })).toEqual({
      ok: true,
      prefs: { hidden: [], order: [], widths: { drive: 'quarter' } },
    })
    expect(parseSectionPrefs({ hidden: [], order: [], widths: { drive: 'third' } }).ok).toBe(false)
    expect(parseSectionPrefs({ hidden: [], order: [], widths: { nope: 'full' } }).ok).toBe(false)
    expect(sectionWidth({ hidden: [], order: [] }, 'brain')).toBe('full')
    expect(sectionWidth({ hidden: [], order: [], widths: { brain: 'half' } }, 'brain')).toBe('half')
  })

  it('placing a section (drag and drop) puts it before the target, among the full order', () => {
    const prefs = { hidden: [], order: [] }
    expect(placeSection(prefs, 'drive', 'brain').slice(0, 2)).toEqual(['drive', 'brain'])
    expect(placeSection(prefs, 'brain', null).at(-1)).toBe('brain')
    expect(placeSection(prefs, 'brain', 'brain')).toEqual([...DASHBOARD_SECTIONS])
  })
})

describe('dashboard section links (wish 2552fdd6)', () => {
  it('names the section a notification lands on', () => {
    expect(dashboardSectionHref('recap')).toBe('/?section=recap')
  })
})

// plan/phase-module-repos.md: the recap's section is published by the module, not named by the core.
describe('published dashboard sections', () => {
  it('the recap section comes from its publication: after Needs you, half wide, shown with module recap', () => {
    expect(DASHBOARD_SECTIONS.indexOf('recap')).toBe(DASHBOARD_SECTIONS.indexOf('needs_you') + 1)
    expect(DEFAULT_SECTION_WIDTH.recap).toBe('half')
    expect(SECTION_MODULE.recap).toBe('recap')
  })

  it('places each after its anchor in publishing order, and refuses a taken id, an unknown anchor or width', () => {
    const c = (id: string, after: string, width = 'half') => ({ id, module: id, after, width }) as never
    expect(placeContributions(['a', 'b'], [c('x', 'a'), c('y', 'a'), c('z', 'b')])).toEqual(['a', 'x', 'y', 'b', 'z'])
    expect(() => placeContributions(['a'], [c('a', 'a')])).toThrow(/already a section/)
    expect(() => placeContributions(['a'], [c('x', 'nope')])).toThrow(/no section/)
    expect(() => placeContributions(['a'], [c('x', 'a', 'huge')])).toThrow(/not full, half or quarter/)
  })
})
