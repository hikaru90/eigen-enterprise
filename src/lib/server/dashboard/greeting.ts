import type { DashboardGreeting, DayPart, GreetingInput } from '$lib/kernel/greeting-tools'
import type { PatternToolView } from '$lib/kernel/pattern-tools'
import type { ToolContext } from '$lib/kernel/types'
import type { CompanyProject, CompanyProjects } from '$lib/server/memory/company-projects'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import { isLlmDailyCapError, isLlmNotConfiguredError } from '$lib/server/llm/errors'

/**
 * dashboard.greeting (owner, 2026-12-20): the line under "Good morning, A".
 *
 * Decision shape: the facts are structure (the person's own registry reads, grouped and counted
 * here, no model); the LLM only writes the line and decides nothing else. The facts are read AS
 * the person (memory.company_projects, dashboard.patterns through the registry with their own
 * context), so the line never mentions what they may not see. People are left out of the facts:
 * the line names projects and areas, never evaluates anyone (observation, not judgment).
 *
 * At most one model call per person per (local day, day part): the line is kept on the person's
 * user_preference row (several app units share the database) and returned from there.
 */

export type KeptGreeting = { day: string; part: DayPart; line: string; writtenAt: string }

export type GreetingDeps = {
  now: () => Date
  /** The company's AI provider is set up (the dashboard's providerMissing check, isCompanyProviderReady). */
  providerReady: () => Promise<boolean>
  /** The lines this person got, newest last. */
  kept: (userId: string) => Promise<KeptGreeting[]>
  keep: (userId: string, lines: KeptGreeting[]) => Promise<void>
  /** A registry tool as the caller (the same context: their roles, their access). */
  run: (ctx: ToolContext, tool: string, input: unknown) => Promise<unknown>
  /** The person's UI language (their choice, else the company's, else English). */
  language: (userId: string) => Promise<string>
  /** The one model call: messages in, the model's JSON text out (gateway, task brain.dashboard_greeting, as the person). */
  write: (userId: string, messages: GreetingMessage[]) => Promise<string>
}

export type GreetingMessage = { role: 'system' | 'user'; content: string }

/** How many kept lines a person's row holds (a few days of day parts). */
const KEEP = 6
/** The line asked for is at most this long; a longer answer is refused, never cut. */
export const GREETING_MAX_CHARS = 240
/** Milestones and deadlines this many days ahead count as "coming up". */
const UPCOMING_DAYS = 14
/** At most this many projects and upcoming dates go to the model. */
const MAX_PROJECTS = 6
const MAX_UPCOMING = 4
const DAY_MS = 24 * 60 * 60 * 1000

export type GreetingFacts = {
  day: string
  part: DayPart
  projects: {
    active: number
    stalled: number
    waiting: number
    /** Projects with tasks closed this week, most first. */
    moving: Array<{ project: string; closedThisWeek: number }>
    /** Projects finished in the last 7 days. */
    finished: string[]
    tasksClosedThisWeek: number
  } | null
  /** Milestones and deadlines in the next 14 days, soonest first. */
  upcoming: Array<{ project: string; kind: 'milestone' | 'deadline'; label: string | null; date: string }>
  /** The last 7 days of changes per area (What's happening), without names. */
  activity: Array<{ area: string; changes: number; people: number }> | null
  /** Nothing notable: no closures, nothing finished, nothing coming up, no activity. */
  quiet: boolean
}

/** Runs a fact read as the person; a switched-off module contributes nothing. */
async function factRead<T>(deps: GreetingDeps, ctx: ToolContext, tool: string, input: unknown): Promise<T | null> {
  try {
    return (await deps.run(ctx, tool, input)) as T
  } catch (err) {
    if (err instanceof KernelError && err.code === 'module_inactive') return null
    throw err
  }
}

const dayOf = (iso: string) => iso.slice(0, 10)
const addDays = (day: string, n: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * DAY_MS).toISOString().slice(0, 10)

function projectFacts(projects: CompanyProject[], day: string): Pick<GreetingFacts, 'projects' | 'upcoming'> {
  const open = projects.filter((p) => p.gtdGroup !== 'done' && p.gtdGroup !== 'someday')
  const weekAgo = addDays(day, -7)
  const until = addDays(day, UPCOMING_DAYS)
  const upcoming: GreetingFacts['upcoming'] = []
  for (const p of open) {
    if (p.deadline && dayOf(p.deadline) >= day && dayOf(p.deadline) <= until) upcoming.push({ project: p.label, kind: 'deadline', label: null, date: dayOf(p.deadline) })
    for (const m of p.milestones) {
      if (!m.done && m.date && dayOf(m.date) >= day && dayOf(m.date) <= until) upcoming.push({ project: p.label, kind: 'milestone', label: m.label, date: dayOf(m.date) })
    }
  }
  return {
    projects: {
      active: projects.filter((p) => p.gtdGroup === 'active').length,
      stalled: projects.filter((p) => p.gtdGroup === 'stalled').length,
      waiting: projects.filter((p) => p.gtdGroup === 'waiting').length,
      moving: open
        .filter((p) => p.closedThisWeek > 0)
        .sort((a, b) => b.closedThisWeek - a.closedThisWeek)
        .slice(0, MAX_PROJECTS)
        .map((p) => ({ project: p.label, closedThisWeek: p.closedThisWeek })),
      finished: projects
        .filter((p) => p.gtdGroup === 'done' && p.completedAt !== null && dayOf(p.completedAt) >= weekAgo)
        .slice(0, MAX_PROJECTS)
        .map((p) => p.label),
      tasksClosedThisWeek: projects.reduce((n, p) => n + p.closedThisWeek, 0),
    },
    upcoming: upcoming.sort((a, b) => a.date.localeCompare(b.date)).slice(0, MAX_UPCOMING),
  }
}

function activityFacts(view: PatternToolView): GreetingFacts['activity'] {
  const byArea = new Map<string, { changes: number; people: Set<string> }>()
  for (const item of view.items) {
    if (item.kind !== 'activity') continue
    const area = byArea.get(item.moduleLabel) ?? { changes: 0, people: new Set<string>() }
    area.changes += item.count
    area.people.add(item.personId)
    byArea.set(item.moduleLabel, area)
  }
  return [...byArea.entries()]
    .map(([area, a]) => ({ area, changes: a.changes, people: a.people.size }))
    .sort((a, b) => b.changes - a.changes)
}

/** The facts the line is written from, read as the person. */
export async function greetingFacts(deps: GreetingDeps, ctx: ToolContext, input: GreetingInput): Promise<GreetingFacts> {
  const [projects, patterns] = await Promise.all([
    factRead<CompanyProjects>(deps, ctx, 'memory.company_projects', {}),
    factRead<PatternToolView>(deps, ctx, 'dashboard.patterns', {}),
  ])
  const p = projects ? projectFacts(projects.projects, input.day) : { projects: null, upcoming: [] }
  const activity = patterns ? activityFacts(patterns) : null
  const quiet =
    (p.projects === null || (p.projects.tasksClosedThisWeek === 0 && p.projects.finished.length === 0)) &&
    p.upcoming.length === 0 &&
    (activity === null || activity.length === 0)
  return { day: input.day, part: input.part, projects: p.projects, upcoming: p.upcoming, activity, quiet }
}

/** The language's English name for the prompt (Intl, structure): `de` → German. */
function languageName(code: string): string {
  return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code
}

export function greetingMessages(facts: GreetingFacts, language: string): GreetingMessage[] {
  const system = [
    "You write the one line under a person's greeting at the top of their company dashboard. The greeting itself (\"Good morning, Ann\") is already shown above your line.",
    `Write in ${languageName(language)} (${language}). One or two short sentences, at most 160 characters in total.`,
    'From the facts, say something specific about where the company stands now: a project that is moving, what was finished this week, a milestone or deadline coming up. Pick one or two things; never a list.',
    `When "quiet" is true, or nothing in the facts is notable, write a short, calm line that fits the ${facts.part} instead, in your own words (never a quote, never attributed to anyone).`,
    'Rules:',
    '- Observations only, never judgment: do not evaluate, praise or blame anyone or anything; no words that rate an amount (such as "only", "just", "finally", "great").',
    '- Name projects and areas, never people. Never invent anything that is not in the facts.',
    '- Warm, calm and plain. No greeting words (no "Good morning", no "Hello"), no name of the reader, no emoji, no markdown, no quotation marks around the line.',
    'Answer with JSON only: {"line": "<the line>"}',
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(facts) },
  ]
}

const answerSchema = z.object({ line: z.string() })

/** The model's answer → the line (parse + validate only; whitespace runs become one space). */
export function parseGreetingLine(text: string): string {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new KernelError('invalid_output', 'The AI answered the greeting line in a form that is not JSON. Try again later.')
  }
  const parsed = answerSchema.safeParse(raw)
  if (!parsed.success) throw new KernelError('invalid_output', 'The AI answered the greeting line without a line. Try again later.')
  const line = parsed.data.line.replace(/\s+/g, ' ').trim()
  if (line.length === 0) throw new KernelError('invalid_output', 'The AI wrote an empty greeting line. Try again later.')
  if (line.length > GREETING_MAX_CHARS) {
    throw new KernelError('invalid_output', `The AI wrote a greeting line of ${line.length} characters (at most ${GREETING_MAX_CHARS}). Try again later.`)
  }
  return line
}

/** The client's day must be today somewhere on earth (UTC−12 … UTC+14): the server's UTC day ±1. */
function assertDayIsNow(day: string, now: Date): void {
  const today = now.toISOString().slice(0, 10)
  if (day < addDays(today, -1) || day > addDays(today, 1)) {
    throw new KernelError('invalid_input', `day ${day} is not today in any time zone (server day ${today}); send your local day.`)
  }
}

/** The caller's line for (day, part): no AI → no_ai; a kept line → it; else written once now and kept. */
export async function greetingFor(deps: GreetingDeps, ctx: ToolContext, input: GreetingInput): Promise<DashboardGreeting> {
  const userId = ctx.principal.id
  assertDayIsNow(input.day, deps.now())
  if (!(await deps.providerReady())) return { status: 'no_ai' }

  const kept = await deps.kept(userId)
  const hit = kept.find((k) => k.day === input.day && k.part === input.part)
  if (hit) return { status: 'written', line: hit.line, writtenAt: hit.writtenAt }

  const [facts, language] = await Promise.all([greetingFacts(deps, ctx, input), deps.language(userId)])
  let text: string
  try {
    text = await deps.write(userId, greetingMessages(facts, language))
  } catch (err) {
    // Known, explicit "AI is off" states only: no provider, or a limit / no credit / no budget.
    if (isLlmNotConfiguredError(err) || isLlmDailyCapError(err)) return { status: 'no_ai' }
    console.error('[dashboard] greeting line failed', err instanceof Error ? err.message : String(err))
    throw new KernelError('invalid_output', 'The AI could not write the greeting line right now. Try again later.')
  }
  const line = parseGreetingLine(text)
  const writtenAt = deps.now().toISOString()
  await deps.keep(userId, [...kept, { day: input.day, part: input.part, line, writtenAt }].slice(-KEEP))
  return { status: 'written', line, writtenAt }
}
