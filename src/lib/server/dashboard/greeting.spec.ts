import type { ToolContext } from '$lib/kernel/types'
import type { CompanyProject } from '$lib/server/memory/company-projects'
import type { PatternToolView } from '$lib/kernel/pattern-tools'
import { describe, expect, it, vi } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { createGreetingTools, dashboardGreetingSchema, KERNEL_GREETING_TOOL_NAMES } from '$lib/kernel/greeting-tools'
import { AiCreditEmptyError, LlmDailyCapError, LlmHttpError, LlmNotConfiguredError } from '$lib/server/llm/errors'
import { greetingFacts, greetingFor, greetingMessages, parseGreetingLine, type GreetingDeps, type KeptGreeting } from './greeting'

const NOW = new Date('2026-12-20T08:30:00Z')
const ann = (roles = ['member']): ToolContext => ({ principal: { id: 'ann', kind: 'human', roles }, requestId: 'r' })

function project(p: Partial<CompanyProject> & Pick<CompanyProject, 'label' | 'gtdGroup'>): CompanyProject {
  return {
    id: p.label,
    owner: { id: 'bob', name: 'Bob' },
    status: 'active',
    roadmap: false,
    focusRank: null,
    deadline: null,
    milestones: [],
    people: [{ id: 'bob', name: 'Bob', open: 2, doneRecent: 1 }],
    nextAction: null,
    closedThisWeek: 0,
    createdAt: '2026-11-01T00:00:00Z',
    completedAt: null,
    ...p,
  } as CompanyProject
}

const PROJECTS = {
  projects: [
    project({ label: 'Website relaunch', gtdGroup: 'active', closedThisWeek: 5, milestones: [{ label: 'Beta', date: '2026-12-23', done: false }] }),
    project({ label: 'Hiring', gtdGroup: 'stalled' }),
    project({ label: 'Tax 2026', gtdGroup: 'waiting', deadline: '2026-12-31' }),
    project({ label: 'Office move', gtdGroup: 'done', completedAt: '2026-12-18T10:00:00Z' }),
  ],
}

const PATTERNS: PatternToolView = {
  digestId: 'd1',
  createdAt: '2026-12-20T06:00:00Z',
  windowStart: '2026-12-13T06:00:00Z',
  windowEnd: '2026-12-20T06:00:00Z',
  items: [
    { id: 'i1', kind: 'activity', personId: 'bob', personName: 'Bob', module: 'drive', moduleLabel: 'Drive', count: 12, days: 4, text: 'Bob changed 12 files in Drive.' },
    { id: 'i2', kind: 'activity', personId: 'cy', personName: 'Cy', module: 'drive', moduleLabel: 'Drive', count: 3, days: 2, text: 'Cy changed 3 files in Drive.' },
    { id: 'i3', kind: 'recurring', personId: 'cy', personName: 'Cy', module: 'drive', moduleLabel: 'Drive', count: 3, days: 3, text: 'Cy works in Drive most days.' },
  ],
}

function fakeDeps(over: Partial<GreetingDeps> = {}) {
  const store = new Map<string, KeptGreeting[]>()
  const deps: GreetingDeps = {
    now: () => NOW,
    providerReady: vi.fn(async () => true),
    kept: vi.fn(async (userId: string) => store.get(userId) ?? []),
    keep: vi.fn(async (userId: string, lines: KeptGreeting[]) => void store.set(userId, lines)),
    run: vi.fn(async (_ctx: ToolContext, tool: string) => {
      if (tool === 'memory.company_projects') return PROJECTS
      if (tool === 'dashboard.patterns') return PATTERNS
      throw new Error(`unexpected tool ${tool}`)
    }),
    language: vi.fn(async () => 'de'),
    write: vi.fn(async () => JSON.stringify({ line: 'Website relaunch: fünf Aufgaben diese Woche erledigt, die Beta folgt am 23.' })),
    ...over,
  }
  return { deps, store }
}

function tool(deps: GreetingDeps) {
  const [t] = createGreetingTools({ port: { greeting: (ctx, input) => greetingFor(deps, ctx, input) } })
  return t
}

describe('dashboard.greeting: the tool', () => {
  it('is a kernel read for admins and members, with the exported output schema', () => {
    const { deps } = fakeDeps()
    const t = tool(deps)
    expect(KERNEL_GREETING_TOOL_NAMES).toEqual(['dashboard.greeting'])
    expect(t).toMatchObject({ name: 'dashboard.greeting', module: 'kernel', auditClass: 'read', permission: { roles: ['admin', 'member'] } })
    expect(t.outputSchema).toBe(dashboardGreetingSchema)
  })

  it('takes the local day part and day, strictly', () => {
    const t = tool(fakeDeps().deps)
    expect(t.inputSchema.safeParse({ part: 'morning', day: '2026-12-20' }).success).toBe(true)
    expect(t.inputSchema.safeParse({ part: 'night', day: '2026-12-20' }).success).toBe(false)
    expect(t.inputSchema.safeParse({ part: 'morning', day: '20.12.2026' }).success).toBe(false)
    expect(t.inputSchema.safeParse({ part: 'morning', day: '2026-02-30' }).success).toBe(false)
    expect(t.inputSchema.safeParse({ part: 'morning', day: '2026-12-20', extra: 1 }).success).toBe(false)
  })

  it('only a person has a dashboard greeting', async () => {
    const t = tool(fakeDeps().deps)
    const agent: ToolContext = { principal: { id: 'bot', kind: 'agent', roles: ['member'] }, requestId: 'r' } as ToolContext
    await expect(t.handler(agent, { part: 'morning', day: '2026-12-20' })).rejects.toMatchObject({ code: 'permission_denied' })
  })

  it('writes the line once, keeps it, and answers in the output schema', async () => {
    const { deps, store } = fakeDeps()
    const out = await tool(deps).handler(ann(), { part: 'morning', day: '2026-12-20' })
    expect(dashboardGreetingSchema.parse(out)).toEqual({
      status: 'written',
      line: 'Website relaunch: fünf Aufgaben diese Woche erledigt, die Beta folgt am 23.',
      writtenAt: NOW.toISOString(),
    })
    expect(deps.write).toHaveBeenCalledTimes(1)
    expect(store.get('ann')).toEqual([{ day: '2026-12-20', part: 'morning', line: (out as { line: string }).line, writtenAt: NOW.toISOString() }])
  })
})

describe('dashboard.greeting: one model call per person per (day, part)', () => {
  it('a kept line for the same (day, part) is returned without a model call or a fact read', async () => {
    const { deps, store } = fakeDeps()
    store.set('ann', [{ day: '2026-12-20', part: 'morning', line: 'Kept line.', writtenAt: '2026-12-20T07:00:00.000Z' }])
    const out = await greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' })
    expect(out).toEqual({ status: 'written', line: 'Kept line.', writtenAt: '2026-12-20T07:00:00.000Z' })
    expect(deps.write).not.toHaveBeenCalled()
    expect(deps.run).not.toHaveBeenCalled()
    expect(deps.keep).not.toHaveBeenCalled()
  })

  it('a second read of the same (day, part) after a write makes no second call', async () => {
    const { deps } = fakeDeps()
    await greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' })
    await greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' })
    expect(deps.write).toHaveBeenCalledTimes(1)
  })

  it('another day part is a new line; the keep holds the last six, newest last', async () => {
    const { deps, store } = fakeDeps()
    const old = Array.from({ length: 6 }, (_, i): KeptGreeting => ({ day: `2026-12-1${i}`, part: 'evening', line: `l${i}`, writtenAt: 'x' }))
    store.set('ann', old)
    await greetingFor(deps, ann(), { part: 'afternoon', day: '2026-12-20' })
    expect(deps.write).toHaveBeenCalledTimes(1)
    const kept = store.get('ann')!
    expect(kept).toHaveLength(6)
    expect(kept.at(-1)).toMatchObject({ day: '2026-12-20', part: 'afternoon' })
    expect(kept[0].line).toBe('l1')
  })

  it('each person has their own line', async () => {
    const { deps } = fakeDeps()
    await greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' })
    await greetingFor(deps, { principal: { id: 'bob', kind: 'human', roles: ['member'] }, requestId: 'r' }, { part: 'morning', day: '2026-12-20' })
    expect(deps.write).toHaveBeenCalledTimes(2)
  })

  it('refuses a day that is not today anywhere (no model call for made-up days)', async () => {
    const { deps } = fakeDeps()
    await expect(greetingFor(deps, ann(), { part: 'morning', day: '2026-12-25' })).rejects.toMatchObject({ code: 'invalid_input' })
    // UTC−12 … UTC+14: the server's day ±1 is fine.
    await expect(greetingFor(deps, ann(), { part: 'evening', day: '2026-12-19' })).resolves.toMatchObject({ status: 'written' })
    await expect(greetingFor(deps, ann(), { part: 'morning', day: '2026-12-21' })).resolves.toMatchObject({ status: 'written' })
    expect(deps.write).toHaveBeenCalledTimes(2)
  })
})

describe('dashboard.greeting: no AI', () => {
  it('no company provider → no_ai, without reading facts or calling a model', async () => {
    const { deps } = fakeDeps({ providerReady: vi.fn(async () => false) })
    expect(await greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' })).toEqual({ status: 'no_ai' })
    expect(deps.run).not.toHaveBeenCalled()
    expect(deps.write).not.toHaveBeenCalled()
    expect(deps.kept).not.toHaveBeenCalled()
  })

  it.each([
    ['the gateway is not configured', new LlmNotConfiguredError('no provider')],
    ['the daily cap is reached', new LlmDailyCapError({ capUsd: 1, spentUsd: 1 })],
    ['the company has no AI credit', new AiCreditEmptyError()],
  ])('%s → no_ai, and nothing is kept', async (_why, err) => {
    const { deps } = fakeDeps({ write: vi.fn(async () => Promise.reject(err)) })
    expect(await greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' })).toEqual({ status: 'no_ai' })
    expect(deps.keep).not.toHaveBeenCalled()
  })

  it('any other gateway failure is a KernelError with a plain message, never a silent no_ai', async () => {
    const { deps } = fakeDeps({ write: vi.fn(async () => Promise.reject(new LlmHttpError(500, 'upstream'))) })
    const err = await greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' }).catch((e) => e)
    expect(err).toBeInstanceOf(KernelError)
    expect(err.message).toBe('The AI could not write the greeting line right now. Try again later.')
    expect(deps.keep).not.toHaveBeenCalled()
  })
})

describe('dashboard.greeting: the facts, read as the person', () => {
  it('runs memory.company_projects and dashboard.patterns with the caller’s own context', async () => {
    const { deps } = fakeDeps()
    const ctx = ann(['admin', 'member'])
    await greetingFor(deps, ctx, { part: 'morning', day: '2026-12-20' })
    expect(deps.run).toHaveBeenCalledWith(ctx, 'memory.company_projects', {})
    expect(deps.run).toHaveBeenCalledWith(ctx, 'dashboard.patterns', {})
  })

  it('groups and counts structurally, with no people in them', async () => {
    const { deps } = fakeDeps()
    const facts = await greetingFacts(deps, ann(), { part: 'morning', day: '2026-12-20' })
    expect(facts).toEqual({
      day: '2026-12-20',
      part: 'morning',
      projects: {
        active: 1,
        stalled: 1,
        waiting: 1,
        moving: [{ project: 'Website relaunch', closedThisWeek: 5 }],
        finished: ['Office move'],
        tasksClosedThisWeek: 5,
      },
      upcoming: [
        { project: 'Website relaunch', kind: 'milestone', label: 'Beta', date: '2026-12-23' },
        { project: 'Tax 2026', kind: 'deadline', label: null, date: '2026-12-31' },
      ],
      activity: [{ area: 'Drive', changes: 15, people: 2 }],
      quiet: false,
    })
    expect(JSON.stringify(facts)).not.toMatch(/Bob|Cy/)
  })

  it('a switched-off module contributes nothing (module_inactive is no error); a quiet company is quiet', async () => {
    const { deps } = fakeDeps({
      run: vi.fn(async () => {
        throw new KernelError('module_inactive', 'off')
      }),
    })
    const facts = await greetingFacts(deps, ann(), { part: 'evening', day: '2026-12-20' })
    expect(facts).toMatchObject({ projects: null, upcoming: [], activity: null, quiet: true })
  })

  it('any other refusal of a fact read is not swallowed', async () => {
    const { deps } = fakeDeps({
      run: vi.fn(async () => {
        throw new KernelError('permission_denied', 'no')
      }),
    })
    await expect(greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' })).rejects.toMatchObject({ code: 'permission_denied' })
    expect(deps.write).not.toHaveBeenCalled()
  })

  it('the prompt asks for the person’s language and carries the facts', async () => {
    const { deps } = fakeDeps()
    await greetingFor(deps, ann(), { part: 'morning', day: '2026-12-20' })
    const [userId, messages] = vi.mocked(deps.write).mock.calls[0]
    expect(userId).toBe('ann')
    expect(messages[0].content).toContain('German (de)')
    expect(messages[0].content).toContain('never judgment')
    expect(JSON.parse(messages[1].content)).toMatchObject({ day: '2026-12-20', part: 'morning' })
  })
})

describe('parseGreetingLine (parse + validate only)', () => {
  it('takes the line and folds whitespace runs', () => {
    expect(parseGreetingLine('{"line":"  Two things\\nmove.  "}')).toBe('Two things move.')
  })

  it.each(['not json', '{"text":"x"}', '{"line":"   "}', JSON.stringify({ line: 'x'.repeat(241) })])('refuses %s', (text) => {
    expect(() => parseGreetingLine(text)).toThrow(KernelError)
  })

  it('greetingMessages is two messages, system then the facts as JSON', () => {
    const facts = { day: '2026-12-20', part: 'evening' as const, projects: null, upcoming: [], activity: null, quiet: true }
    const messages = greetingMessages(facts, 'en')
    expect(messages.map((m) => m.role)).toEqual(['system', 'user'])
    expect(messages[0].content).toContain('English (en)')
    expect(messages[0].content).toContain('fits the evening')
    expect(JSON.parse(messages[1].content)).toEqual(facts)
  })
})
