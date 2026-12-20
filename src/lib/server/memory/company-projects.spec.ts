import { describe, expect, it } from 'vitest'
import { groupCompanyProjects, gtdGroupOf, nextActionOf, type ProjectFacts } from './company-projects'

const now = new Date('2026-12-09T12:00:00Z')
const ann = { id: 'ann', name: 'Ann' }
const ben = { id: 'ben', name: 'Ben' }

function facts(over: Partial<ProjectFacts> & { id: string }): ProjectFacts {
  return {
    label: over.id,
    owner: ann,
    status: 'active',
    roadmap: false,
    focusRank: null,
    deadline: null,
    milestones: [],
    people: [],
    nextAction: { title: 'Do it', responsibleId: 'ann' },
    closedThisWeek: 0,
    tasks: { done: 0, total: 0 },
    createdAt: '2026-11-01T00:00:00.000Z',
    completedAt: null,
    ...over,
  }
}

describe('gtdGroupOf', () => {
  it('active with no next action is stalled; the owner’s next action is active; someone else’s is waiting', () => {
    expect(gtdGroupOf(facts({ id: 'a', nextAction: null }), now)).toBe('stalled')
    expect(gtdGroupOf(facts({ id: 'a' }), now)).toBe('active')
    expect(gtdGroupOf(facts({ id: 'a', nextAction: { title: 'x', responsibleId: 'ben' } }), now)).toBe('waiting')
  })
  it('someday is someday whatever its next action', () => {
    expect(gtdGroupOf(facts({ id: 'a', status: 'someday', nextAction: null }), now)).toBe('someday')
  })
  it('completed within 14 days is done; older (or without a completion time) is not listed', () => {
    expect(gtdGroupOf(facts({ id: 'a', status: 'completed', completedAt: '2026-11-26T12:00:00Z' }), now)).toBe('done')
    expect(gtdGroupOf(facts({ id: 'a', status: 'completed', completedAt: '2026-11-25T11:59:59Z' }), now)).toBeNull()
    expect(gtdGroupOf(facts({ id: 'a', status: 'completed', completedAt: null }), now)).toBeNull()
  })
})

describe('nextActionOf', () => {
  const t = (title: string, assigneeId: string, dueOn: string | null, created: string, status: 'open' | 'done' = 'open') => ({
    title,
    assigneeId,
    status,
    dueOn,
    createdAt: new Date(created),
  })
  it('the designated next action is the owner’s', () => {
    expect(nextActionOf('ann', { title: 'Mine' }, [t('Theirs', 'ben', '2026-12-01', '2026-11-01')])).toEqual({ title: 'Mine', responsibleId: 'ann' })
  })
  it('else the open assigned task due first (undated last, then oldest) — its assignee is responsible', () => {
    const tasks = [
      t('Done', 'cy', '2026-11-01', '2026-10-01', 'done'),
      t('Undated', 'cy', null, '2026-10-01'),
      t('Later', 'cy', '2026-12-20', '2026-10-01'),
      t('Soon', 'ben', '2026-12-10', '2026-11-05'),
      t('Soon older', 'dee', '2026-12-10', '2026-11-01'),
    ]
    expect(nextActionOf('ann', null, tasks)).toEqual({ title: 'Soon older', responsibleId: 'dee' })
    expect(nextActionOf('ann', null, [t('Done', 'cy', null, '2026-10-01', 'done')])).toBeNull()
  })
})

describe('groupCompanyProjects', () => {
  it('Roadmap first, then stalled, active, waiting, someday, done; then owner, focus rank, label', () => {
    const out = groupCompanyProjects(
      [
        facts({ id: 'done', status: 'completed', completedAt: '2026-12-08T00:00:00Z' }),
        facts({ id: 'old', status: 'completed', completedAt: '2026-11-01T00:00:00Z' }),
        facts({ id: 'someday', status: 'someday' }),
        facts({ id: 'waiting', nextAction: { title: 'x', responsibleId: 'ben' } }),
        facts({ id: 'ben-b', owner: ben, nextAction: { title: 'y', responsibleId: 'ben' } }),
        facts({ id: 'ann-z', focusRank: 1 }),
        facts({ id: 'ann-a' }),
        facts({ id: 'stalled', nextAction: null }),
        facts({ id: 'roadmap', roadmap: true, owner: ben, status: 'someday' }),
      ],
      now,
    )
    expect(out.map((p) => [p.id, p.gtdGroup])).toEqual([
      ['roadmap', 'someday'],
      ['stalled', 'stalled'],
      ['ann-z', 'active'],
      ['ann-a', 'active'],
      ['ben-b', 'active'],
      ['waiting', 'waiting'],
      ['someday', 'someday'],
      ['done', 'done'],
    ])
  })
  it('who keeps projects the member owns or has people-rows in', () => {
    const out = groupCompanyProjects(
      [
        facts({ id: 'bens', owner: ben }),
        facts({ id: 'helping', people: [{ id: 'ben', name: 'Ben', open: 1, doneRecent: 0 }] }),
        facts({ id: 'other' }),
      ],
      now,
      'ben',
    )
    expect(out.map((p) => p.id).sort()).toEqual(['bens', 'helping'])
  })
})
