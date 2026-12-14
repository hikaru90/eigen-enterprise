import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { CompanyProjects } from '$lib/server/memory/company-projects'
import type { MemberNextActions } from '$lib/server/memory/project-focus'
import type { PrivacyReader } from '$lib/server/privacy/rule'
import {
  bucketPerDay,
  rankTeam,
  TEAM_DAYS_DEFAULT,
  TEAM_DAYS_MAX,
  topProjectsOf,
  windowDays,
  windowStart,
  type TeamMemberKind,
  type TeamOverview,
  type TeamRow,
} from '$lib/server/memory/team-overview'
import type { ClosureCount, ClosureDay } from '$lib/server/tasks/closures'
import { TEAM_TOOL_NAMES } from './manifest'

/**
 * The Projects page's two reads (plan/phase-projects-gtd.md, "Tools"): memory.team_overview and
 * memory.company_projects. Only what the viewer may see; private work is counted, never named.
 */

export { TEAM_TOOL_NAMES }

export type TeamMember = { id: string; name: string; picture: string | null; kind: TeamMemberKind }

export type TeamServices = {
  members(): Promise<TeamMember[]>
  closureDays(since: Date): Promise<ClosureDay[]>
  closureCounts(since: Date): Promise<ClosureCount[]>
  companyProjects(viewerId: string, who?: string): Promise<CompanyProjects>
  /** RLS-correct: a colleague's private next actions are counted (project-focus.ts memberNextActionsCounted). */
  nextActions(viewerId: string, memberId: string): Promise<MemberNextActions>
  /** Privacy mode for the viewer ($lib/server/privacy): hidden people get no row. */
  privacy: PrivacyReader
}

/** Runs another registry tool as the same principal (live: the app kernel's registry). */
export type RunTool = (ctx: ToolContext, name: string, input: unknown) => Promise<unknown>

export type TeamToolDeps = { services?: () => Promise<TeamServices>; run?: RunTool; now?: () => Date }

const liveRun: RunTool = async (ctx, name, input) => {
  const { appKernel } = await import('$lib/server/boot')
  return (await appKernel()).registry.execute(name, input, ctx)
}

async function liveServices(): Promise<TeamServices> {
  const [{ getDb }, closures, live, focus, members, profile] = await Promise.all([
    import('$lib/server/db'),
    import('$lib/server/tasks/closures'),
    import('$lib/server/memory/company-projects-live'),
    import('$lib/server/memory/project-focus'),
    import('$lib/server/members/db-store'),
    import('$lib/profile/profile'),
  ])
  return {
    members: async () =>
      (await members.dbMemberStore.listMembers()).map((m) => ({
        id: m.id,
        name: m.name,
        picture: m.avatarSha256 && profile.isAvatarSha(m.avatarSha256) ? profile.avatarUrl(m.avatarSha256) : null,
        kind: m.kind === 'coworker' ? 'coworker' : 'person',
      })),
    closureDays: (since) => closures.closureDays(getDb(), { since }),
    closureCounts: (since) => closures.closureCounts(getDb(), { since }),
    companyProjects: async (viewerId, who) => {
      // The Roadmap is created lazily in the company owner's Memory (roadmap_ensure_project, drizzle/0120),
      // which also adopts the legacy roadmap rows. It leads every view, so it must exist before the read —
      // the removed pinned card ensured it the same way (the roadmap store runs the same core function).
      const { ensureCompanyRoadmapProject } = await import('$lib/server/memory/company-roadmap')
      const roadmapId = await ensureCompanyRoadmapProject()
      const { projects } = await live.loadCompanyProjects(viewerId, who === undefined ? {} : { who })
      // roadmap_ensure_project is per user: a Roadmap system project left in a former owner's Memory is
      // not the company's Roadmap (its link lands on the same board), so only the owner's one is listed.
      return { projects: projects.filter((p) => !p.roadmap || p.id === roadmapId) }
    },
    nextActions: (viewerId, memberId) => focus.memberNextActionsCounted(viewerId, memberId, 3),
    privacy: async (viewerId) => (await import('$lib/server/privacy')).livePrivacy(viewerId),
  }
}

const overviewInput = z
  .object({
    days: z.number().int().min(1).max(TEAM_DAYS_MAX).optional().describe(`Window in days (default ${TEAM_DAYS_DEFAULT}, max ${TEAM_DAYS_MAX}).`),
  })
  .strict()
const projectsInput = z
  .object({
    who: z.string().min(1).optional().describe('Only projects this member (id from tasks.assignees / members.list) owns or works on.'),
    group: z.string().optional().describe('Reserved; unused.'),
  })
  .strict()

const READERS = { roles: ['admin', 'member', 'agent'] }

export function createTeamTools(opts: TeamToolDeps = {}): ToolDescriptor[] {
  const services = opts.services ?? liveServices
  const run = opts.run ?? liveRun
  const now = opts.now ?? (() => new Date())
  return [
    {
      name: 'memory.team_overview',
      module: 'memory',
      summary:
        'The team at a glance (Projects page): one row per person and AI co-worker (kind), most tasks closed in the last `days` (default 7) first. Each row: presence, closed (private tasks counted), applause received, perDay (UTC days, oldest first), their top 3 active projects you may see with each next action, and their top 3 next actions — titled only where you may read them, the rest as privateCount.',
      auditClass: 'read',
      inputSchema: overviewInput,
      permission: READERS,
      handler: async (ctx, input) => {
        const days = overviewInput.parse(input).days ?? TEAM_DAYS_DEFAULT
        return teamOverview(await services(), run, ctx, days, now())
      },
    },
    {
      name: 'memory.company_projects',
      module: 'memory',
      summary:
        'Every project you may see (yours, colleagues’ company-visible ones, the Roadmap first) in GTD groups: stalled (active, no next action), active, waiting (the next action is someone else’s), someday, done (completed in the last 14 days). Each with owner, status, focusRank, deadline, milestones, people (open / done in the last 7 days), nextAction {title, responsibleId}, closedThisWeek. `who` keeps projects that member owns or works on.',
      auditClass: 'read',
      inputSchema: projectsInput,
      permission: READERS,
      handler: async (ctx, input) => {
        const i = projectsInput.parse(input)
        return (await services()).companyProjects(ctx.principal.id, i.who)
      },
    },
  ]
}

async function presenceOf(run: RunTool, ctx: ToolContext): Promise<{ status: Map<string, string> | null; reason: string | null }> {
  try {
    const r = (await run(ctx, 'messages.presence', {})) as { people: Array<{ userId: string; status: string }> }
    return { status: new Map(r.people.map((p) => [p.userId, p.status])), reason: null }
  } catch (err) {
    // Presence is a person's read (and Messages may be off): said in `unavailable`, never guessed.
    const refused = err instanceof KernelError && (err.code === 'permission_denied' || err.code === 'module_inactive')
    if (refused) return { status: null, reason: err.message }
    throw err
  }
}

export async function teamOverview(s: TeamServices, run: RunTool, ctx: ToolContext, days: number, now: Date): Promise<TeamOverview> {
  const viewerId = ctx.principal.id
  const since = windowStart(now, days)
  const dayKeys = windowDays(now, days)
  const [everyone, perDay, counts, projects, presence, privacy] = await Promise.all([
    s.members(),
    s.closureDays(since),
    s.closureCounts(since),
    s.companyProjects(viewerId),
    presenceOf(run, ctx),
    s.privacy(viewerId),
  ])
  const members = privacy.visiblePeople(everyone)
  const applause = new Map(counts.map((c) => [c.principalId, c.applauseReceived]))
  const rows: TeamRow[] = []
  for (const m of members) {
    const mine = perDay.filter((d) => d.principalId === m.id)
    const buckets = bucketPerDay(dayKeys, mine)
    const last = mine.reduce<Date | null>((a, d) => (a === null || d.lastClosedAt > a ? d.lastClosedAt : a), null)
    const next = await s.nextActions(viewerId, m.id)
    rows.push({
      id: m.id,
      name: m.name,
      picture: m.picture,
      kind: m.kind,
      presence: presence.status?.get(m.id) ?? null,
      closed: buckets.reduce((a, b) => a + b, 0),
      applauseReceived: applause.get(m.id) ?? 0,
      perDay: buckets,
      lastClosedAt: last?.toISOString() ?? null,
      topProjects: topProjectsOf(m.id, projects.projects),
      nextActions: {
        items: next.items.map((i) => ({ kind: i.kind, id: i.id, title: i.title, project: i.project })),
        privateCount: next.privateCount,
      },
    })
  }
  return {
    days,
    timeZone: 'UTC',
    rows: rankTeam(rows),
    unavailable: presence.reason ? [{ part: 'presence', reason: presence.reason }] : [],
  }
}
