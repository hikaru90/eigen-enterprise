import type { RecapFacts, RecapMember, RecapReader } from './types'
import { dayRange, localTime } from './time'

/**
 * The facts of one recap, picked by code (never by the model): the member's own registry reads —
 * the same read tools the dashboard (dashboard.inbox) uses, as the member, so they see exactly what
 * they may see — filtered to the window since their last recap. Observations only: counts, titles
 * and names, what a camera could have seen; no judgment of anybody. A switched-off module's section
 * is null and its tools are not run. A read that fails fails the recap (it is retried), never a
 * silently thinner recap.
 */

export type FactsDeps = { read: RecapReader; active: (moduleId: string) => Promise<boolean> }
export type FactsWindow = { from: Date; to: Date; timeZone: string; day: string }

/** How many titles a list carries (the counts stay complete). */
const MAX_ITEMS = 5
/** Co-workers whose runs are read, and runs per co-worker (as the dashboard reads them). */
const MAX_COWORKERS = 12
const RUNS_PER_COWORKER = 20

const within = (at: string | Date | null | undefined, w: FactsWindow) => {
  if (at === null || at === undefined) return false
  const t = new Date(at).getTime()
  return t >= w.from.getTime() && t < w.to.getTime()
}

type Conversation = { id: string; title: string; unread?: number }

async function messages(d: FactsDeps, member: RecapMember): Promise<RecapFacts['messages']> {
  const { conversations } = await d.read<{ conversations: Conversation[] }>(member, 'messages.list_channels', {})
  const unread = conversations.filter((c) => (c.unread ?? 0) > 0)
  return {
    unread: unread.reduce((n, c) => n + (c.unread ?? 0), 0),
    conversations: unread
      .map((c) => ({ title: c.title, unread: c.unread ?? 0 }))
      .sort((a, b) => b.unread - a.unread || a.title.localeCompare(b.title))
      .slice(0, MAX_ITEMS),
  }
}

type Call = { title: string; state: string; endedAt: string | null }

async function calls(d: FactsDeps, member: RecapMember, w: FactsWindow): Promise<RecapFacts['calls']> {
  const { calls: list } = await d.read<{ calls: Call[] }>(member, 'calls.list', { limit: 50 })
  const ended = list
    .filter((c) => c.state === 'ended' && within(c.endedAt, w))
    .map((c) => ({ title: c.title, endedAt: c.endedAt as string }))
    .sort((a, b) => a.endedAt.localeCompare(b.endedAt))
  return { ended: ended.slice(0, MAX_ITEMS) }
}

type Task = {
  title: string
  status: 'open' | 'done'
  createdAt: string
  completedAt: string | null
  assigner: { name: string }
  assignee: { name: string }
}

async function tasks(d: FactsDeps, member: RecapMember, w: FactsWindow): Promise<RecapFacts['tasks']> {
  const { assignedToMe, assignedByMe } = await d.read<{ assignedToMe: Task[]; assignedByMe: Task[] }>(member, 'tasks.list', {})
  return {
    givenToYou: assignedToMe
      .filter((t) => within(t.createdAt, w))
      .map((t) => ({ title: t.title, by: t.assigner.name }))
      .slice(0, MAX_ITEMS),
    doneForYou: assignedByMe
      .filter((t) => t.status === 'done' && within(t.completedAt, w))
      .map((t) => ({ title: t.title, by: t.assignee.name }))
      .slice(0, MAX_ITEMS),
    openForYou: assignedToMe.filter((t) => t.status === 'open').length,
  }
}

type DriveItem = { type: 'file' | 'folder'; id: string; name: string; updatedAt: string | Date; trashedAt: string | null }

async function drive(d: FactsDeps, member: RecapMember, w: FactsWindow): Promise<RecapFacts['drive']> {
  const [mine, shared] = await Promise.all([
    d.read<{ items: DriveItem[] }>(member, 'drive.list', {}),
    d.read<{ items: DriveItem[] }>(member, 'drive.shared_with_me', {}),
  ])
  const byId = new Map<string, DriveItem>()
  for (const i of [...mine.items, ...shared.items])
    if (i.type === 'file' && i.trashedAt === null && within(i.updatedAt, w)) byId.set(i.id, i)
  const names = [...byId.values()].map((i) => i.name).sort((a, b) => a.localeCompare(b))
  return { changed: names.length, names: names.slice(0, MAX_ITEMS) }
}

type Coworker = { id: string; name: string }
type Run = { status: string; endedAt: string | null }

async function coworkers(d: FactsDeps, member: RecapMember, w: FactsWindow): Promise<RecapFacts['coworkers']> {
  const { coworkers: list } = await d.read<{ coworkers: Coworker[] }>(member, 'coworkers.list', {})
  const work = await Promise.all(
    list.slice(0, MAX_COWORKERS).map(async (c) => {
      const { runs } = await d.read<{ runs: Run[] }>(member, 'coworkers.runs', { user_id: c.id, limit: RUNS_PER_COWORKER })
      return { name: c.name, runs: runs.filter((r) => r.status === 'done' && within(r.endedAt, w)).length }
    }),
  )
  return { work: work.filter((x) => x.runs > 0) }
}

/** calendar.list's entry; a colleague's event (read-only in the calendar) has `event: null` and is not the person's day. */
type Occurrence = { title: string; start: string; allDay: boolean; event?: unknown }

async function today(d: FactsDeps, member: RecapMember, w: FactsWindow): Promise<RecapFacts['today']> {
  const range = dayRange(w.day, w.timeZone)
  const { occurrences } = await d.read<{ occurrences: Occurrence[] }>(member, 'calendar.list', {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
  })
  return {
    events: occurrences
      .filter((o) => o.event !== null)
      .map((o) => ({ title: o.title, start: o.allDay ? '' : localTime(new Date(o.start), w.timeZone), allDay: o.allDay }))
      .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start))
      .slice(0, MAX_ITEMS),
  }
}

async function when<T>(d: FactsDeps, moduleId: string, read: () => Promise<T>): Promise<T | null> {
  return (await d.active(moduleId)) ? read() : null
}

export async function gatherFacts(d: FactsDeps, member: RecapMember, w: FactsWindow): Promise<RecapFacts> {
  const [m, c, t, f, k, today_] = await Promise.all([
    when(d, 'messages', () => messages(d, member)),
    when(d, 'calls', () => calls(d, member, w)),
    // Tasks are Memory's (src/lib/core-modules/memory/task-tools.ts).
    when(d, 'memory', () => tasks(d, member, w)),
    when(d, 'drive', () => drive(d, member, w)),
    when(d, 'coworkers', () => coworkers(d, member, w)),
    when(d, 'calendar', () => today(d, member, w)),
  ])
  return {
    window: { from: w.from.toISOString(), to: w.to.toISOString() },
    messages: m,
    calls: c,
    tasks: t,
    drive: f,
    coworkers: k,
    today: today_,
  }
}

/**
 * Whether anything happened in the window. Open tasks and today's calendar are context for a
 * recap, not news: alone they send nothing.
 */
export function hasActivity(f: RecapFacts): boolean {
  return (
    (f.messages?.unread ?? 0) > 0 ||
    (f.calls?.ended.length ?? 0) > 0 ||
    (f.tasks?.givenToYou.length ?? 0) > 0 ||
    (f.tasks?.doneForYou.length ?? 0) > 0 ||
    (f.drive?.changed ?? 0) > 0 ||
    (f.coworkers?.work.length ?? 0) > 0
  )
}
