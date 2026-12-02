import { describe, expect, it } from 'vitest'
import { planLightningDeck, type LightningTaskCandidate } from './plan'

const task = (id: string, day: string, project: string | null = null): LightningTaskCandidate => ({
  thoughtId: id,
  title: `Task ${id}`,
  createdAt: `2026-11-${day}T08:00:00Z`,
  project: project ? { id: project, label: `Project ${project}` } : null,
})

describe('planLightningDeck', () => {
  it('derives the kind from state and opens with an action, then mixes chores in', () => {
    const deck = planLightningDeck({
      tasks: [task('a', '10'), task('b', '05', 'p1'), task('c', '01')],
      stuckProjects: [{ id: 'p2', label: 'Sewer', targetDate: null }],
      hidden: new Set(),
    })
    expect(deck.map((i) => [i.kind, i.ref])).toEqual([
      ['do', 't:b'],
      ['sort', 't:c'],
      ['unblock', 'p:p2'],
      ['sort', 't:a'],
    ])
  })

  it('leaves out hidden targets', () => {
    const deck = planLightningDeck({
      tasks: [task('a', '10'), task('b', '05', 'p1')],
      stuckProjects: [{ id: 'p2', label: 'Sewer', targetDate: null }],
      hidden: new Set(['a', 'p2']),
    })
    expect(deck.map((i) => i.ref)).toEqual(['t:b'])
  })

  it('is empty when nothing is open', () => {
    expect(planLightningDeck({ tasks: [], stuckProjects: [], hidden: new Set() })).toEqual([])
  })

  it('caps a deck at 12 cards', () => {
    const tasks = Array.from({ length: 30 }, (_, i) => task(`t${i}`, String(10 + (i % 10)), i % 2 ? 'p' : null))
    const stuck = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, label: `P${i}`, targetDate: null }))
    expect(planLightningDeck({ tasks, stuckProjects: stuck, hidden: new Set() })).toHaveLength(12)
  })
})
