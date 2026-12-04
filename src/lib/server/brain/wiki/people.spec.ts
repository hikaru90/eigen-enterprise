import { describe, expect, it } from 'vitest'
import { parsePage } from './markdown'
import { buildPeoplePages, type WikiOrgPerson } from './people'

/** Person and role pages are code-built from profile + org chart only (plan/phase-brain-wiki.md §3.1). */
describe('people pages', () => {
  const people: WikiOrgPerson[] = [
    { userId: 'u_anna', name: 'Anna Berg', kind: 'human', title: 'CEO', accountabilities: ['Strategy'], reportsToUserIds: [] },
    { userId: 'u_martin', name: 'Martin Kühn', kind: 'human', title: 'Design Lead', accountabilities: ['Brand', 'Website'], reportsToUserIds: ['u_anna'] },
    { userId: 'u_bot', name: 'Scout', kind: 'coworker', title: 'Design Lead', accountabilities: ['Research'], reportsToUserIds: ['u_martin'] },
  ]

  it('one person page per human with only profile facts; one role page per title naming its holders', () => {
    const pages = buildPeoplePages(people)
    expect(pages.map((p) => p.slug).sort()).toEqual(['person/anna-berg', 'person/martin-kuhn', 'role/ceo', 'role/design-lead'])
    const martin = pages.find((p) => p.slug === 'person/martin-kuhn')!
    expect(martin).toMatchObject({ kind: 'person', entityKey: 'person:u_martin', indexLine: 'Martin Kühn, Design Lead.' })
    expect(parsePage(martin.body).sections).toEqual([
      { anchor: 'profile', heading: 'Profile', text: '- Name: Martin Kühn\n- Position: [[role/design-lead]]\n- Reports to: [[person/anna-berg]]', cites: ['profile:u_martin'] },
    ])
    const role = pages.find((p) => p.slug === 'role/design-lead')!
    expect(role.body).toContain('- [[person/martin-kuhn]]')
    expect(role.body).toContain('- Scout (AI co-worker)')
    expect(role.body).toContain('- Research')
  })

  it('is deterministic and changes only when the profile does', () => {
    expect(buildPeoplePages(people)).toEqual(buildPeoplePages([...people].reverse()))
    const renamed = buildPeoplePages(people.map((p) => (p.userId === 'u_anna' ? { ...p, title: 'Founder' } : p)))
    expect(renamed.find((p) => p.entityKey === 'person:u_anna')!.indexLine).toBe('Anna Berg, Founder.')
  })
})
