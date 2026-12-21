/**
 * Pure view logic for Memory › Projects (plan/phase-projects-gtd.md, "The page"): the list's GTD
 * groups, the kanban's columns, the timeline's bars and the team row's sparkline. Structure only —
 * the groups themselves come from memory.company_projects (gtdGroup); nothing here decides meaning.
 */

export type BoardGroup = 'stalled' | 'active' | 'waiting' | 'someday' | 'done'
export const BOARD_GROUPS: readonly BoardGroup[] = ['stalled', 'active', 'waiting', 'someday', 'done']

export type BoardView = 'list' | 'kanban' | 'timeline'
export const BOARD_VIEWS: readonly BoardView[] = ['list', 'kanban', 'timeline']

/** The view without a `?view=` (owner 2026-12-20: the board first, like a kanban of cards). */
export const DEFAULT_BOARD_VIEW: BoardView = 'kanban'

/** `?view=` → a view; anything else is the default board. */
export function boardViewOf(raw: string | null): BoardView {
  return (BOARD_VIEWS as readonly string[]).includes(raw ?? '') ? (raw as BoardView) : DEFAULT_BOARD_VIEW
}

type Grouped = { gtdGroup: BoardGroup; roadmap: boolean }

/** The list's groups in GTD order, empty ones left out; the Roadmap first inside its group (input order otherwise). */
export function groupForList<P extends Grouped>(projects: P[]): Array<{ group: BoardGroup; projects: P[] }> {
  return BOARD_GROUPS.map((group) => ({
    group,
    projects: roadmapFirst(projects.filter((p) => p.gtdGroup === group)),
  })).filter((g) => g.projects.length > 0)
}

function roadmapFirst<P extends { roadmap: boolean }>(list: P[]): P[] {
  return [...list.filter((p) => p.roadmap), ...list.filter((p) => !p.roadmap)]
}

export type KanbanColumn = 'active' | 'someday' | 'completed'
/** Left to right the way work flows: what may come, what runs, what is done. */
export const KANBAN_COLUMNS: readonly KanbanColumn[] = ['someday', 'active', 'completed']

export type ProjectPriority = 'high' | 'medium' | 'low'

/**
 * A project's priority, read from its owner's focus order (memory.set_project_focus) — no field of
 * its own (owner 2026-12-20). Per owner, their active projects in focus order (ranked first, then the
 * unranked): the top third is high, the middle third medium, the rest low. Someday is low; a
 * completed project has none (absent from the map). Structure only: a rank turned into a band.
 */
export function priorityByProject<
  P extends { id: string; owner: { id: string }; focusRank: number | null; status: string },
>(projects: P[]): Map<string, ProjectPriority> {
  const out = new Map<string, ProjectPriority>()
  const byOwner = new Map<string, P[]>()
  for (const p of projects) {
    if (p.status === 'someday') out.set(p.id, 'low')
    if (p.status !== 'active') continue
    byOwner.set(p.owner.id, [...(byOwner.get(p.owner.id) ?? []), p])
  }
  for (const list of byOwner.values()) {
    const ordered = [...list].sort(
      (a, b) => (a.focusRank ?? Number.POSITIVE_INFINITY) - (b.focusRank ?? Number.POSITIVE_INFINITY),
    )
    const n = ordered.length
    ordered.forEach((p, i) => out.set(p.id, i < n / 3 ? 'high' : i < (2 * n) / 3 ? 'medium' : 'low'))
  }
  return out
}

/** Done over all tasks of a project, as a whole percent (0 when it has no tasks yet). */
export function progressPct(tasks: { done: number; total: number }): number {
  return tasks.total > 0 ? Math.round((tasks.done / tasks.total) * 100) : 0
}

/** Kanban columns are the project's status: stalled / waiting projects are active ones. */
export function kanbanColumns<P extends Grouped & { id: string; status: string }>(
  projects: P[],
  order: BoardOrder = {},
): Record<KanbanColumn, P[]> {
  const out: Record<KanbanColumn, P[]> = { active: [], someday: [], completed: [] }
  for (const p of projects) {
    const col = (KANBAN_COLUMNS as readonly string[]).includes(p.status) ? (p.status as KanbanColumn) : null
    if (col) out[col].push(p)
  }
  // The person's arrangement orders the column, the Roadmap included (owner 2026-12-21: a card dragged
  // above the Roadmap stays there); what they never arranged follows, the Roadmap leading it.
  for (const c of KANBAN_COLUMNS) out[c] = arranged(roadmapFirst(out[c]), order[c] ?? [])
  return out
}

/**
 * The person's own board order (memory.set_projects_board_order, owner 2026-12-21): per column,
 * the project ids in the order they dragged them. Their view only — nobody else's board changes.
 */
export type BoardOrder = Partial<Record<KanbanColumn, string[]>>

/** The most ids one column keeps (a board with more projects keeps the rest in the board's order). */
export const BOARD_ORDER_MAX = 500

/** The arranged ids first, in their order; every other project after them, in the board's order. */
function arranged<P extends { id: string }>(list: P[], ids: string[]): P[] {
  const at = new Map(ids.map((id, i) => [id, i]))
  const placed = list.filter((p) => at.has(p.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!)
  return [...placed, ...list.filter((p) => !at.has(p.id))]
}

/**
 * A column's new order after dropping `id` before `beforeId` (null: at the end). `shown` is the column
 * as the board shows it now; ids arranged earlier but not shown (another `who` filter) keep their place
 * after the shown ones, so a filtered view never forgets the rest.
 */
export function placeInColumn(shown: string[], stored: string[], id: string, beforeId: string | null): string[] {
  // Dropped on its own place: before whatever follows it, so it stays where it is.
  if (beforeId === id) beforeId = shown[shown.indexOf(id) + 1] ?? null
  const rest = shown.filter((x) => x !== id)
  const at = beforeId === null ? rest.length : rest.indexOf(beforeId)
  const next = [...rest.slice(0, at < 0 ? rest.length : at), id, ...rest.slice(at < 0 ? rest.length : at)]
  const seen = new Set(next)
  return [...next, ...stored.filter((x) => !seen.has(x))].slice(0, BOARD_ORDER_MAX)
}

/** Who may drag a card: only its owner (memory.set_project_status refuses everyone else). */
export function canMove(project: { owner: { id: string } }, viewerId: string): boolean {
  return project.owner.id === viewerId
}

/** A 0..1 position in the list of my own active projects after moving `id` one step (null: can't). */
export function focusAfter(ownActiveIds: string[], id: string, step: -1 | 1): { after: string | null } | null {
  const at = ownActiveIds.indexOf(id)
  const target = at + step
  if (at < 0 || target < 0 || target >= ownActiveIds.length) return null
  const rest = ownActiveIds.filter((x) => x !== id)
  return { after: target === 0 ? null : rest[target - 1] }
}

const DAY_MS = 86_400_000

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

export type TimelineRow<P> = {
  project: P
  leftPct: number
  widthPct: number
  milestones: Array<{ label: string; done: boolean; pct: number }>
}

export type TimelineLayout<P> = {
  startMs: number
  endMs: number
  todayPct: number
  rows: TimelineRow<P>[]
  undated: P[]
}

type Timed = Grouped & {
  createdAt: string
  deadline: string | null
  milestones: Array<{ label: string; date: string | null; done: boolean }>
}

/**
 * One bar per project from createdAt to its deadline, milestones as dots, today as a line. The
 * range spans every bar, every dated milestone and today (a day of padding each side). Projects
 * without a deadline go to `undated`.
 */
export function timelineLayout<P extends Timed>(projects: P[], now: Date): TimelineLayout<P> {
  const ordered = roadmapFirst(projects)
  const dated = ordered.filter((p) => ms(p.deadline) !== null && ms(p.createdAt) !== null)
  const undated = ordered.filter((p) => !dated.includes(p))
  const today = now.getTime()
  const points = [today]
  for (const p of dated) {
    points.push(ms(p.createdAt)!, ms(p.deadline)!)
    for (const m of p.milestones) {
      const t = ms(m.date)
      if (t !== null) points.push(t)
    }
  }
  const startMs = Math.min(...points) - DAY_MS
  const endMs = Math.max(...points) + DAY_MS
  const span = endMs - startMs
  const pct = (t: number) => ((t - startMs) / span) * 100
  const rows = dated.map((project) => {
    const a = ms(project.createdAt)!
    const b = Math.max(ms(project.deadline)!, a)
    return {
      project,
      leftPct: pct(a),
      widthPct: Math.max(pct(b) - pct(a), 0.5),
      milestones: project.milestones.flatMap((m) => {
        const t = ms(m.date)
        return t === null ? [] : [{ label: m.label, done: m.done, pct: pct(t) }]
      }),
    }
  })
  return { startMs, endMs, todayPct: pct(today), rows, undated }
}

/** An SVG polyline `points` string for a sparkline of `values` in a width × height box (2 px inset). */
export function sparklinePoints(values: number[], width: number, height: number): string {
  if (values.length === 0) return ''
  const max = Math.max(...values, 1)
  const inset = 2
  const h = height - inset * 2
  const step = values.length === 1 ? 0 : (width - inset * 2) / (values.length - 1)
  return values
    .map((v, i) => `${round(inset + i * step)},${round(inset + h - (Math.max(v, 0) / max) * h)}`)
    .join(' ')
}

const round = (n: number) => Math.round(n * 10) / 10
