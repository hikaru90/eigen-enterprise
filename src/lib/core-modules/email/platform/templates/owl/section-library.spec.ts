import { describe, expect, it } from 'vitest'
import { OWL } from './format'
import { keyOwlSectionRoot, owlIdsIn, reapplySavedSection, remintFragmentIds, savedSectionProblem, withElementIds } from './section-library'
import { slotsFromFragment } from './slots'
import type { OwlDoc } from './studio'

const SECTION = `<table role="presentation" data-owl-component="heading" data-owl-role="section" data-owl-id="w3"><tbody><tr><td data-owl-id="w4"><h2 data-owl-id="w5" data-owl-slot="heading" data-owl-slot-type="text">Hello</h2></td></tr></tbody></table>`
const SAVED_ID = '0b9f3c1e-5d0e-4a1b-9c62-2f0e1c3b4a55'

describe('savedSectionProblem', () => {
  it('accepts one annotated root', () => {
    expect(savedSectionProblem(SECTION)).toBeNull()
  })
  it('refuses empty, unannotated or many-rooted html, saying why', () => {
    expect(savedSectionProblem('  ')).toMatch(/no HTML/)
    expect(savedSectionProblem('<table><tr><td>x</td></tr></table>')).toMatch(/builder HTML/)
    expect(savedSectionProblem(`${SECTION}${SECTION}`)).toMatch(/exactly one root/)
  })
})

describe('keyOwlSectionRoot', () => {
  it('marks the root as a section keyed by the saved section id (replacing a starter key)', () => {
    const html = keyOwlSectionRoot(SECTION, SAVED_ID)
    expect(html).toContain(`${OWL.component}="${SAVED_ID}"`)
    expect(html).toContain(`${OWL.role}="section"`)
    expect(html).not.toContain(`${OWL.component}="heading"`)
  })
})

describe('remintFragmentIds', () => {
  it('gives every element a fresh id above the reserved ones', () => {
    const reserved = new Set(['w1', 'w9'])
    const html = remintFragmentIds(SECTION, reserved)
    const ids = [...owlIdsIn(html)]
    expect(ids.length).toBeGreaterThanOrEqual(3)
    for (const id of ids) expect(Number(id.slice(1))).toBeGreaterThan(9)
    for (const id of ids) expect(reserved.has(id)).toBe(true)
  })
})

describe('reapplySavedSection', () => {
  const shell = '<!DOCTYPE html><html><head></head><body data-owl-id="w1"><!--owl:sections--></body></html>'
  const base = keyOwlSectionRoot(SECTION, SAVED_ID)
  const doc: OwlDoc = {
    owl: 'v1',
    shell,
    sections: [
      { id: 's1', key: SAVED_ID, label: 'Heading', html: base },
      { id: 's2', key: 'text', label: 'Text', html: '<table data-owl-role="section" data-owl-id="w20"><tbody><tr><td data-owl-id="w21">x</td></tr></tbody></table>' },
    ],
    slotValues: { w5: 'Our spring sale' },
  }

  it('swaps the new html into every section taken from it and keeps each slot value by name', () => {
    const changed = base.replace('<h2 ', '<h2 style="color:#ff0000;" ')
    const out = reapplySavedSection(doc, SAVED_ID, changed)
    expect(out.replaced).toBe(1)
    const section = out.doc.sections[0]!
    expect(section.html).toContain('color:#ff0000')
    const [slot] = slotsFromFragment(section.html)
    expect(slot!.name).toBe('heading')
    expect(out.doc.slotValues[slot!.owlId]).toBe('Our spring sale')
    expect(out.doc.slotValues.w5).toBeUndefined()
    // The other section and the shell keep their ids; nothing collides.
    expect(out.doc.sections[1]).toEqual(doc.sections[1])
    for (const id of owlIdsIn(section.html)) expect(['w1', 'w20', 'w21']).not.toContain(id)
  })

  it('leaves a doc that never took the section alone', () => {
    const other = { ...doc, sections: [doc.sections[1]!] }
    expect(reapplySavedSection(other, SAVED_ID, base)).toEqual({ doc: other, replaced: 0 })
  })
})

describe('withElementIds', () => {
  it('gives sections from the library their element ids, all different, and leaves the others alone', () => {
    const bare = SECTION.replace(/ data-owl-id="[^"]+"/g, '')
    const doc: OwlDoc = { owl: 'v1', shell: '<body data-owl-id="w9"></body>', sections: [{ id: 'a', key: 'heading', label: 'A', html: bare }, { id: 'b', key: 'heading', label: 'B', html: SECTION }, { id: 'c', key: 'heading', label: 'C', html: bare }], preheader: '', slotValues: {} }
    const out = withElementIds(doc)
    expect(out.sections[1]!.html).toBe(SECTION)
    const ids = out.sections.flatMap((s) => slotsFromFragment(s.html).map((x) => x.owlId))
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(3)
  })
})
