import { describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext } from '$lib/kernel/types'
import type { TeamOverview } from '$lib/server/memory/team-overview'
import { privacyOff, privacyView } from '$lib/server/privacy/rule'
import { createTeamTools, TEAM_TOOL_NAMES, type TeamServices } from './team-tools'

const ctx: ToolContext = { principal: { id: 'ann', kind: 'human', roles: ['member'] }, requestId: 'r1' }
const now = new Date('2026-12-09T15:00:00Z')

function services(over: Partial<TeamServices> = {}): TeamServices {
  return {
    members: async () => [
      { id: 'ann', name: 'Ann', picture: null, kind: 'person' },
      { id: 'ben', name: 'Ben', picture: '/avatar/x', kind: 'person' },
      { id: 'bot', name: 'Scout', picture: null, kind: 'coworker' },
    ],
    closureDays: async () => [
      { principalId: 'ben', projectEntityId: null, day: '2026-12-08', closed: 2, lastClosedAt: new Date('2026-12-08T10:00:00Z') },
      { principalId: 'ben', projectEntityId: 'p1', day: '2026-12-09', closed: 1, lastClosedAt: new Date('2026-12-09T09:00:00Z') },
      { principalId: 'bot', projectEntityId: null, day: '2026-12-09', closed: 3, lastClosedAt: new Date('2026-12-09T08:00:00Z') },
    ],
    closureCounts: async () => [{ principalId: 'ben', closed: 3, applauseReceived: 4 }],
    companyProjects: async () => ({
      projects: [
        { id: 'p1', label: 'Launch', owner: { id: 'ben', name: 'Ben' }, status: 'active', focusRank: 1, nextAction: { title: 'Call Acme', responsibleId: 'ben' } },
      ] as never,
    }),
    nextActions: async (_viewer, member) =>
      member === 'ben'
        ? { items: [{ kind: 'own', id: 't1', title: 'Call Acme', project: { entityId: 'p1', label: 'Launch' } }], privateCount: 2 }
        : { items: [], privateCount: 0 },
    boardOrder: async () => ({}),
    setBoardColumnOrder: async (_viewer, column, ids) => ({ [column]: ids }),
    privacy: privacyOff,
    ...over,
  }
}

function tool(name: string, s: TeamServices, run = vi.fn(async () => ({ people: [{ userId: 'ben', status: 'online' }, { userId: 'ann', status: 'away' }, { userId: 'bot', status: 'available' }] }))) {
  return createTeamTools({ services: async () => s, run, now: () => now }).find((t) => t.name === name)!
}

describe('memory.team_overview', () => {
  it('reads are registered for members and the agent; arranging the board is a person’s own write', () => {
    const tools = createTeamTools()
    expect(tools.map((t) => t.name)).toEqual([...TEAM_TOOL_NAMES])
    for (const t of tools.filter((x) => x.name !== 'memory.set_projects_board_order')) {
      expect(t.auditClass).toBe('read')
      expect(t.permission.roles).toEqual(['admin', 'member', 'agent'])
    }
    const arrange = tools.find((x) => x.name === 'memory.set_projects_board_order')!
    expect(arrange.auditClass).toBe('mutate')
    expect(arrange.permission.roles).toEqual(['admin', 'member'])
  })

  it('one row per person and AI co-worker, ranked by closed (AI included), with sparkline, presence and next actions', async () => {
    const out = (await tool('memory.team_overview', services()).handler(ctx, {})) as TeamOverview
    expect(out.days).toBe(7)
    expect(out.timeZone).toBe('UTC')
    expect(out.rows.map((r) => [r.id, r.kind, r.closed])).toEqual([
      ['ben', 'person', 3],
      ['bot', 'coworker', 3],
      ['ann', 'person', 0],
    ])
    const ben = out.rows[0]!
    expect(ben.perDay).toEqual([0, 0, 0, 0, 0, 2, 1])
    expect(ben.applauseReceived).toBe(4)
    expect(ben.presence).toBe('online')
    expect(ben.picture).toBe('/avatar/x')
    expect(ben.topProjects).toEqual([{ id: 'p1', label: 'Launch', nextAction: 'Call Acme' }])
    expect(ben.nextActions).toEqual({ items: [{ kind: 'own', id: 't1', title: 'Call Acme', project: { entityId: 'p1', label: 'Launch' } }], privateCount: 2 })
    expect(out.unavailable).toEqual([])
  })

  it('takes days (max 31) and refuses more', async () => {
    const out = (await tool('memory.team_overview', services()).handler(ctx, { days: 3 })) as TeamOverview
    expect(out.rows[0]!.perDay).toEqual([0, 2, 1])
    await expect(tool('memory.team_overview', services()).handler(ctx, { days: 32 })).rejects.toThrow()
  })

  it('presence refused (an agent principal) is named in unavailable, statuses null', async () => {
    const run = vi.fn(async () => {
      throw new KernelError('permission_denied', 'only a person can read presence')
    })
    const out = (await tool('memory.team_overview', services(), run as never).handler(ctx, {})) as TeamOverview
    expect(out.rows.every((r) => r.presence === null)).toBe(true)
    expect(out.unavailable).toEqual([{ part: 'presence', reason: 'only a person can read presence' }])
  })

  it('any other presence failure fails the read', async () => {
    const run = vi.fn(async () => {
      throw new Error('boom')
    })
    await expect(tool('memory.team_overview', services(), run as never).handler(ctx, {})).rejects.toThrow('boom')
  })
})

describe('memory.company_projects', () => {
  it('reads as the caller, passing who through', async () => {
    const companyProjects = vi.fn(async () => ({ projects: [] }))
    const s = services({ companyProjects })
    await tool('memory.company_projects', s).handler(ctx, {})
    await tool('memory.company_projects', s).handler(ctx, { who: 'ben' })
    expect(companyProjects.mock.calls).toEqual([['ann', undefined], ['ann', 'ben']])
  })

  it('passes explicit from/to date range through to companyProjects', async () => {
    const companyProjects = vi.fn(async () => ({ projects: [] }))
    const s = services({ companyProjects })
    const from = '2026-12-01T00:00:00.000Z'
    const to = '2026-12-08T23:59:59.999Z'
    await tool('memory.company_projects', s).handler(ctx, { who: 'ben', from, to })
    expect(companyProjects).toHaveBeenCalledWith('ann', 'ben', { from, to })
  })
})

describe('memory.team_overview in privacy mode (phase-privacy-mode.md P3)', () => {
  it('a hidden person gets no row; co-workers stay', async () => {
    const privacy = async (viewerId: string | null) =>
      privacyView(
        { on: true, shownUserIds: ['ben'] },
        [
          { id: 'ann', kind: 'human' },
          { id: 'ben', kind: 'human' },
          { id: 'bot', kind: 'coworker' },
        ],
        viewerId,
        { hidden: () => 'Hidden person', unnamed: () => 'Unnamed person' },
      )
    const asBen: ToolContext = { principal: { id: 'ben', kind: 'human', roles: ['member'] }, requestId: 'r2' }
    const out = (await tool('memory.team_overview', services({ privacy })).handler(asBen, {})) as TeamOverview
    expect(out.rows.map((r) => r.id).sort()).toEqual(['ben', 'bot'])
    // Ann is hidden from everyone but herself.
    const own = (await tool('memory.team_overview', services({ privacy })).handler(ctx, {})) as TeamOverview
    expect(own.rows.map((r) => r.id).sort()).toEqual(['ann', 'ben', 'bot'])
  })
})

describe('memory.set_projects_board_order', () => {
  const a = '7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f60'
  const b = '7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f61'

  it('arranges one column of the caller’s own board, and company_projects returns it', async () => {
    const setBoardColumnOrder = vi.fn(async (_v: string, column: string, ids: string[]) => ({ [column]: ids }))
    const s = services({ setBoardColumnOrder, boardOrder: async () => ({ active: [b, a] }) })
    const out = await tool('memory.set_projects_board_order', s).handler(ctx, { column: 'active', project_entity_ids: [b, a] })
    expect(setBoardColumnOrder).toHaveBeenCalledWith('ann', 'active', [b, a])
    expect(out).toEqual({ boardOrder: { active: [b, a] } })
    const read = (await tool('memory.company_projects', s).handler(ctx, {})) as { boardOrder: unknown }
    expect(read.boardOrder).toEqual({ active: [b, a] })
  })

  it('refuses a column that is no board column', async () => {
    await expect(
      tool('memory.set_projects_board_order', services()).handler(ctx, { column: 'waiting', project_entity_ids: [a] }),
    ).rejects.toThrow()
  })
})
