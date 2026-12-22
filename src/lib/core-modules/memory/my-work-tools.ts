import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { MY_WORK_TOOL_NAMES } from './manifest'

/**
 * memory.my_work (wish b3333130 + 1010d6d6): Projects › Tasks, "everything
 * assigned to me" in one list — a Getting-Things-Done view, not a tracker of
 * its own. It owns no data: it reads the existing registry tools as the same
 * principal (so every permission, row-level rule and activation gate still
 * applies) and only merges, filters to what is open and mine, and sorts.
 *
 *  - own        my tasks the brain read from my thoughts (memory.list_tasks)
 *  - assigned   tasks colleagues gave me (tasks.list → assignedToMe, open)
 *  - follow_up  contacts whose follow-up is due or near (contacts.follow_ups)
 *  - reminder   my reminders with something due now (reminders.list)
 *
 * Handover pages are gone (owner 2026-11-28, removed 2026-12-22): `handover` is still accepted in
 * `sources`, so a module that names it keeps working, and reads nothing. The tasks handover entries
 * had created are ordinary assigned tasks and are listed as such.
 *
 * A source whose plugin is off is named in `unavailable` (never silently
 * dropped); any other failure fails the whole read.
 */

export { MY_WORK_TOOL_NAMES }

export const MY_WORK_SOURCES = ['own', 'assigned', 'follow_up', 'reminder'] as const
export type MyWorkSource = (typeof MY_WORK_SOURCES)[number]

export type MyWorkItem = {
  source: MyWorkSource
  id: string
  title: string
  /** Who or what it comes from (the assigner, the task's project…); null = me. */
  from: string | null
  /** ISO day or instant it is due / comes up; null = undated. */
  when: string | null
  /** The app page it lives on. */
  href: string
}

export type MyWorkResult = {
  items: MyWorkItem[]
  unavailable: Array<{ source: MyWorkSource; reason: string }>
}

/** Runs another registry tool as the same principal (live: the app kernel's registry). */
export type RunTool = (ctx: ToolContext, name: string, input: unknown) => Promise<unknown>
export type MyWorkToolDeps = { run?: RunTool }

const liveRun: RunTool = async (ctx, name, input) => {
  const { appKernel } = await import('$lib/server/boot')
  return (await appKernel()).registry.execute(name, input, ctx)
}

type OwnTask = { id: string; title: string; status: string; dueAt: string | null; project: { label: string } | null }
type Assigned = { id: string; title: string; dueOn: string | null; status: string; assigner: { name: string } }
type FollowUp = { id: string; name: string; nextStep: string | null; nextFollowUpOn: string }
type Reminder = { id: string; title: string; due: { oldestAt: string } | null }

export const MY_WORK_HREF = {
  own: '/m/memory/tasks',
  assigned: '/m/memory/tasks',
  reminders: '/m/memory/reminders',
  contact: (id: string) => `/m/email/people/${id}`,
} as const

/** What `sources` accepts: the sources, and the retired `handover` (reads nothing). */
const ACCEPTED_SOURCES = ['own', 'assigned', 'handover', 'follow_up', 'reminder'] as const

const myWorkInput = z
  .object({
    sources: z.array(z.enum(ACCEPTED_SOURCES)).optional().describe('Optional subset of sources to read (defaults to all). handover is accepted but reads nothing: handover pages were removed.'),
    from: z.string().datetime({ offset: true }).nullable().optional().describe('Optional inclusive lower bound ISO timestamp.'),
    to: z.string().datetime({ offset: true }).nullable().optional().describe('Optional inclusive upper bound ISO timestamp.'),
    includeUndated: z.boolean().optional().describe('When from/to is set, whether undated items stay included (default true).'),
  })
  .strict()

type MyWorkInput = z.infer<typeof myWorkInput>

export function createMyWorkTools(opts: MyWorkToolDeps = {}): ToolDescriptor[] {
  const run = opts.run ?? liveRun
  return [
    {
      name: 'memory.my_work',
      module: 'memory',
      summary:
        'Everything assigned to the person in one list (Projects › Tasks): their own open tasks from their thoughts, open tasks colleagues assigned to them, contact follow-ups due soon, and reminders due now. Each item has source (own / assigned / follow_up / reminder), title, from (who or what it comes from), when (due day or time) and href (the page it lives on); soonest first, undated last. Optional `sources` limits which sources are fetched; optional `from`/`to` filters by date. Sources whose plugin is off are listed in unavailable.',
      auditClass: 'read',
      inputSchema: myWorkInput,
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx, input) => collectMyWork(ctx, run, myWorkInput.parse(input ?? {})),
    },
  ]
}

function itemInDateRange(
  when: string | null,
  from: string | null | undefined,
  to: string | null | undefined,
  includeUndated: boolean,
): boolean {
  if (!from && !to) return true
  if (!when) return includeUndated
  const ms = Date.parse(when.length === 10 ? `${when}T12:00:00.000Z` : when)
  if (Number.isNaN(ms)) return includeUndated
  if (from && ms < Date.parse(from)) return false
  if (to && ms > Date.parse(to)) return false
  return true
}

async function collectMyWork(ctx: ToolContext, run: RunTool, opts: MyWorkInput): Promise<MyWorkResult> {
  const wanted = new Set<string>(opts.sources ?? MY_WORK_SOURCES)
  const unavailable: MyWorkResult['unavailable'] = []
  /**
   * A source's read. Reported in `unavailable` (with the source's own words): a switched-off
   * plugin, or a source that refuses this person.
   * Everything else throws.
   */
  const read = async <T>(source: MyWorkSource, name: string, input: unknown = {}): Promise<T | null> => {
    try {
      return (await run(ctx, name, input)) as T
    } catch (err) {
      const off = err instanceof KernelError && err.code === 'module_inactive'
      const refused = err instanceof KernelError && err.code === 'permission_denied'
      if (off || refused) {
        if (!unavailable.some((u) => u.source === source)) unavailable.push({ source, reason: err.message })
        return null
      }
      throw err
    }
  }

  const [own, assigned, followUps, reminders] = await Promise.all([
    wanted.has('own') ? read<{ tasks: OwnTask[] }>('own', 'memory.list_tasks', { status: 'open' }) : Promise.resolve(null),
    wanted.has('assigned') ? read<{ assignedToMe: Assigned[] }>('assigned', 'tasks.list') : Promise.resolve(null),
    wanted.has('follow_up') ? read<{ followUps: FollowUp[] }>('follow_up', 'contacts.follow_ups') : Promise.resolve(null),
    wanted.has('reminder') ? read<{ reminders: Reminder[] }>('reminder', 'reminders.list') : Promise.resolve(null),
  ])

  const items: MyWorkItem[] = []
  for (const t of assigned?.assignedToMe ?? []) {
    if (t.status !== 'open') continue
    items.push({ source: 'assigned', id: t.id, title: t.title, from: t.assigner.name, when: t.dueOn, href: MY_WORK_HREF.assigned })
  }
  for (const t of own?.tasks ?? []) {
    if (t.status !== 'open') continue
    items.push({ source: 'own', id: t.id, title: t.title, from: t.project?.label ?? null, when: t.dueAt, href: MY_WORK_HREF.own })
  }
  for (const f of followUps?.followUps ?? []) {
    items.push({
      source: 'follow_up',
      id: f.id,
      title: f.nextStep ? `${f.name}: ${f.nextStep}` : f.name,
      from: null,
      when: f.nextFollowUpOn,
      href: MY_WORK_HREF.contact(f.id),
    })
  }
  for (const r of reminders?.reminders ?? []) {
    if (!r.due) continue
    items.push({ source: 'reminder', id: r.id, title: r.title, from: null, when: r.due.oldestAt, href: MY_WORK_HREF.reminders })
  }

  const includeUndated = opts.includeUndated ?? true
  const filtered = items.filter((item) => itemInDateRange(item.when, opts.from, opts.to, includeUndated))

  // Soonest first, undated last; stable within equal keys (the source order above).
  const sorted = filtered
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      if (a.item.when === b.item.when) return a.i - b.i
      if (a.item.when === null) return 1
      if (b.item.when === null) return -1
      return a.item.when < b.item.when ? -1 : 1
    })
    .map((x) => x.item)
  return { items: sorted, unavailable }
}
