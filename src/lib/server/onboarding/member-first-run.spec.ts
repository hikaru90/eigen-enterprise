import { describe, expect, it, vi } from 'vitest'

vi.mock('$lib/server/db/auth-db', () => ({ authDb: {} }))
vi.mock('$lib/server/db', () => ({ getDb: vi.fn() }))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: vi.fn() }))

import {
  firstRunTeam,
  inviterNameIn,
  memberFirstRunFor,
  memberWelcomeTurn,
  type OrgChartPerson,
} from './member-first-run'

const people: OrgChartPerson[] = [
  { id: 'owner', name: 'Olga Owner', image: '/img/o.png', kind: 'human', title: 'CEO' },
  { id: 'cw1', name: 'Mara', image: null, kind: 'coworker', title: 'Researcher' },
  { id: 'p2', name: 'Paul', image: null, kind: 'human', title: null },
  { id: 'me', name: 'Bea New', image: null, kind: 'human', title: null },
]

describe('memberFirstRunFor — who sees the member first-run', () => {
  it('a joined member (invite or open join) on their first arrival', () => {
    expect(memberFirstRunFor({ harness: false, companyOnboarding: false, welcomeCompleted: false })).toBe(true)
  })

  it('never twice: completed or skipped means never again', () => {
    expect(memberFirstRunFor({ harness: false, companyOnboarding: false, welcomeCompleted: true })).toBe(false)
  })

  it('not the owner (or an admin while no provider works): they get the company onboarding, unchanged', () => {
    expect(memberFirstRunFor({ harness: false, companyOnboarding: true, welcomeCompleted: false })).toBe(false)
  })

  it('never harness accounts: they never see product surfaces', () => {
    expect(memberFirstRunFor({ harness: true, companyOnboarding: false, welcomeCompleted: false })).toBe(false)
  })
})

describe('the team act', () => {
  it('shows the people here with picture, name and position — no AI co-workers, never the newcomer', () => {
    expect(firstRunTeam(people, 'me')).toEqual([
      { id: 'owner', name: 'Olga Owner', image: '/img/o.png', title: 'CEO' },
      { id: 'p2', name: 'Paul', image: null, title: null },
    ])
  })

  it('names the inviter from the org chart; no line when there is no inviter or they left', () => {
    expect(inviterNameIn(people, 'owner')).toBe('Olga Owner')
    expect(inviterNameIn(people, null)).toBeNull()
    expect(inviterNameIn(people, 'gone')).toBeNull()
    expect(inviterNameIn(people, 'cw1')).toBeNull()
  })
})

describe('memberWelcomeTurn — the brain’s fixed first words', () => {
  it('greets by name and introduces the company’s brain, with an example question', () => {
    const text = memberWelcomeTurn('Bea', 'Cerberus Blue')
    expect(text).toContain('Welcome, Bea.')
    expect(text).toContain('Cerberus Blue')
    expect(text).toContain('What are we working on right now?')
  })

  it('says nothing invented when the name or the company name is unknown', () => {
    const text = memberWelcomeTurn(null, null)
    expect(text.startsWith('Welcome.')).toBe(true)
    expect(text).not.toMatch(/null|undefined/)
  })
})
