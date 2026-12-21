import { describe, expect, it } from 'vitest'
import { dashboardSectionHref, DASHBOARD_SECTIONS, DEFAULT_SECTION_WIDTH, moveSection, parseSectionPrefs, placeContributions, placeSection, SECTION_MODULE, SECTION_TRACKS, sectionLayout, sectionSpans, sectionWidth, type SectionId, type SectionWidth } from './sections'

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

  describe('the grid never leaves a column empty (owner 2026-12-21: "it looks unfinished and honestly it looks broken")', () => {
    const widths = (w: Partial<Record<SectionId, SectionWidth>>) => (id: SectionId) => w[id] ?? DEFAULT_SECTION_WIDTH[id]
    /** The rows as the grid lays them: spans added up until a row of 12 tracks is full. */
    const rowsOf = (spans: Record<string, number>, ids: SectionId[]) => {
      const rows: number[][] = [[]]
      let used = 0
      for (const id of ids) {
        if (used + spans[id]! > SECTION_TRACKS) {
          rows.push([])
          used = 0
        }
        rows.at(-1)!.push(spans[id]!)
        used += spans[id]!
      }
      return rows
    }

    it('brain full, then Needs you (half) and Calls (quarter): the second row splits 2 : 1 across the whole width', () => {
      const ids: SectionId[] = ['brain', 'needs_you', 'calls']
      const spans = sectionSpans(ids, widths({}), 4)
      expect(spans).toEqual({ brain: 12, needs_you: 8, calls: 4 })
    })

    it('two, three or four sections in a row share it evenly; a lone half or quarter takes the row', () => {
      const q = widths({ needs_you: 'quarter', messages: 'quarter', email: 'quarter', drive: 'quarter' })
      expect(sectionSpans(['needs_you', 'messages'], q, 4)).toEqual({ needs_you: 6, messages: 6 })
      expect(sectionSpans(['needs_you', 'messages', 'email'], q, 4)).toEqual({ needs_you: 4, messages: 4, email: 4 })
      expect(sectionSpans(['needs_you', 'messages', 'email', 'drive'], q, 4)).toEqual({ needs_you: 3, messages: 3, email: 3, drive: 3 })
      expect(sectionSpans(['messages'], widths({}), 4)).toEqual({ messages: 12 })
      expect(sectionSpans(['calls'], widths({}), 4)).toEqual({ calls: 12 })
    })

    it('every row of every mix ends at the right edge, on four columns and on two', () => {
      const all = DASHBOARD_SECTIONS.filter((id) => id !== 'recap') as SectionId[]
      const mixes: Partial<Record<SectionId, SectionWidth>>[] = [{}, { brain: 'quarter', needs_you: 'quarter' }, { messages: 'full', calls: 'half', today: 'half' }]
      for (const mix of mixes) {
        for (const columns of [2, 4] as const) {
          for (let n = 1; n <= all.length; n++) {
            const ids = all.slice(0, n)
            for (const row of rowsOf(sectionSpans(ids, widths(mix), columns), ids)) expect(row.reduce((a, b) => a + b, 0)).toBe(SECTION_TRACKS)
          }
        }
      }
    })

    it('on two columns a half is the whole row, two quarters share one', () => {
      expect(sectionSpans(['needs_you', 'calls', 'today'], widths({}), 2)).toEqual({ needs_you: 12, calls: 6, today: 6 })
    })
  })
})
