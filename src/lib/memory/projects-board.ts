/**
 * Pure view logic for Memory › Projects (plan/phase-projects-gtd.md, "The page"): the list's GTD
 * groups, the kanban's columns, the timeline's bars and the team row's sparkline. Structure only —
 * the groups themselves come from memory.company_projects (gtdGroup); nothing here decides meaning.
 */

export type BoardGroup = 'stalled' | 'active' | 'waiting' | 'someday' | 'done'
export const BOARD_GROUPS: readonly BoardGroup[] = ['stalled', 'active', 'waiting', 'someday', 'done']

export type BoardView = 'list' | 'kanban' | 'timeline'
export const BOARD_VIEWS: readonly BoardView[] = ['list', 'kanban', 'timeline']

/** `?view=` → a view; anything else is the default list. */
export function boardViewOf(raw: string | null): BoardView {
  return (BOARD_VIEWS as readonly string[]).includes(raw ?? '') ? (raw as BoardView) : 'list'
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
export const KANBAN_COLUMNS: readonly KanbanColumn[] = ['active', 'someday', 'completed']

/** Kanban columns are the project's status: stalled / waiting projects are active ones. */
export function kanbanColumns<P extends Grouped & { status: string }>(projects: P[]): Record<KanbanColumn, P[]> {
  const out: Record<KanbanColumn, P[]> = { active: [], someday: [], completed: [] }
  for (const p of projects) {
    const col = (KANBAN_COLUMNS as readonly string[]).includes(p.status) ? (p.status as KanbanColumn) : null
    if (col) out[col].push(p)
  }
  for (const c of KANBAN_COLUMNS) out[c] = roadmapFirst(out[c])
  return out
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
