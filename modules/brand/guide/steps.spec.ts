import { describe, expect, it } from 'vitest'
import { brandGuideAnswer } from '../decision-kinds'
import { FLAWS } from './progress'
import { CANVAS_BOXES, FIT_PAIRS, PHASES, STEPS } from './steps'

/** Every { en, de } in the process, with its path. */
function texts(value: unknown, path = ''): { path: string; en: unknown; de: unknown }[] {
  if (!value || typeof value !== 'object') return []
  const v = value as Record<string, unknown>
  if ('en' in v || 'de' in v) return [{ path, en: v.en, de: v.de }]
  return Object.entries(v).flatMap(([k, x]) => texts(x, `${path}/${k}`))
}

describe('the brand process', () => {
  it('has every text in English and German', () => {
    const all = texts([PHASES, STEPS])
    expect(all.length).toBeGreaterThan(300)
    expect(all.filter((t) => typeof t.en !== 'string' || typeof t.de !== 'string' || !t.en.trim() || !t.de.trim())).toEqual([])
  })

  it('joins the same answers in both languages', () => {
    const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((h) => h[1]).sort()
    for (const f of STEPS.flatMap((s) => s.fields)) if ('join' in f && f.join) expect(holes(f.join.de), f.id).toEqual(holes(f.join.en))
  })

  it('uses each field id once and refers only to steps and fields that exist', () => {
    const fields = STEPS.flatMap((s) => s.fields.map((f) => f.id))
    const steps = STEPS.map((s) => s.id)
    expect(new Set(fields).size).toBe(fields.length)
    expect(new Set(steps).size).toBe(steps.length)
    for (const s of STEPS) {
      const own = s.fields.map((f) => f.id)
      expect(own, s.id).toEqual(expect.arrayContaining([...s.needs, ...(s.judge?.fields ?? []), ...(s.suggest ? [s.suggest.field] : []), ...(s.today ? [s.today] : [])]))
      // A step rests on earlier steps only: the process has one direction.
      for (const a of s.after ?? []) expect(steps.indexOf(a), `${s.id} after ${a}`).toBeLessThan(steps.indexOf(s.id))
      // What the language model may suggest, the decision model must be able to judge.
      if (s.suggest) expect(s.judge, s.id).toBeDefined()
    }
    for (const id of [...CANVAS_BOXES, ...FIT_PAIRS.flatMap((p) => p.steps)]) expect(steps).toContain(id)
  })

  it('has a sentence for everything the decision model can say about an answer', () => {
    expect([...brandGuideAnswer.choices].sort()).toEqual(['good', ...FLAWS].sort())
  })
})
