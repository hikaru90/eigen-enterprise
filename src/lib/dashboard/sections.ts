/**
 * The dashboard's sections (wish 57d4249f, "the dashboard is the person's inbox"): one per
 * sidebar entry, each shown only while its module is active. A person hides/shows and reorders
 * them (dashboard.set_sections); the choice is kept per user (user_preference.dashboard_sections).
 * Shared by the server (validation, the registry tools) and the dashboard.
 *
 * The kernel's own sections are listed here; an official module contributes its section by
 * publishing it (plan/phase-module-repos.md: `published/dashboard.ts`, carried by the SDK), and it is
 * placed after the section it names — the core never names a module's section itself.
 */
import { PUBLISHED_DASHBOARD_SECTIONS } from '../../../contracts/sdk/official/published'
import {
  SECTION_FOCUS_PARAM as SDK_SECTION_FOCUS_PARAM,
  SECTION_WIDTHS as SDK_SECTION_WIDTHS,
  dashboardSectionHref as sdkDashboardSectionHref,
  type DashboardSectionContribution,
} from '../../../contracts/sdk/official/dashboard'

/** The kernel's sections in their default order: Company brain first, even over Needs you (owner wish), then the module sections in sidebar order. */
const KERNEL_SECTIONS = ['brain', 'needs_you', 'messages', 'coworkers', 'calls', 'today', 'email', 'drive', 'security'] as const
type KernelSectionId = (typeof KERNEL_SECTIONS)[number]
type PublishedSectionId = (typeof PUBLISHED_DASHBOARD_SECTIONS)[number]['id']
export type SectionId = KernelSectionId | PublishedSectionId

/** How wide a section sits in the dashboard's 4-column grid (wish 2508e9b0); narrow screens show every section full width. */
export const SECTION_WIDTHS = SDK_SECTION_WIDTHS
export type SectionWidth = (typeof SECTION_WIDTHS)[number]

/** The module a kernel section reads from; null = the kernel's own (Needs you gathers from every module; Security is the owner's and admins'). */
const KERNEL_SECTION_MODULE: Record<KernelSectionId, string | null> = {
  needs_you: null,
  messages: 'messages',
  coworkers: 'coworkers',
  calls: 'calls',
  today: 'calendar',
  email: 'email',
  drive: 'drive',
  brain: 'memory',
  security: null,
}

/** Default widths: the Company brain full (owner wish); lists half; the small glance sections (calls, today, security) a quarter. */
const KERNEL_SECTION_WIDTH: Record<KernelSectionId, SectionWidth> = {
  brain: 'full',
  needs_you: 'half',
  messages: 'half',
  coworkers: 'half',
  calls: 'quarter',
  today: 'quarter',
  email: 'half',
  drive: 'half',
  security: 'quarter',
}

/**
 * The default order: the kernel's sections with each published one placed right after the section
 * it names (in publishing order). Fails loud on an id that is taken, an `after` that names no
 * section, or a width that is not one — at import, so a bad publication never reaches a person.
 */
export function placeContributions(
  kernel: readonly string[],
  contributions: readonly DashboardSectionContribution[],
): string[] {
  const order = [...kernel]
  for (const c of contributions) {
    if (order.includes(c.id)) throw new Error(`dashboard: module ${c.module} publishes section ${c.id}, which is already a section`)
    if (!(SECTION_WIDTHS as readonly string[]).includes(c.width))
      throw new Error(`dashboard: section ${c.id} of module ${c.module} has width ${JSON.stringify(c.width)}, not full, half or quarter`)
    const at = order.indexOf(c.after)
    if (at < 0) throw new Error(`dashboard: section ${c.id} of module ${c.module} goes after ${c.after}, which is no section`)
    // After its anchor and after sections placed there before it, so publishing order is kept.
    let i = at + 1
    while (i < order.length && contributions.some((p) => p.id === order[i] && p.after === c.after)) i += 1
    order.splice(i, 0, c.id)
  }
  return order
}

/** The default order of every section (kernel + published). */
export const DASHBOARD_SECTIONS = placeContributions(KERNEL_SECTIONS, PUBLISHED_DASHBOARD_SECTIONS) as unknown as readonly [SectionId, ...SectionId[]]

/** The module a section reads from; null = the kernel's own. */
export const SECTION_MODULE: Record<SectionId, string | null> = {
  ...KERNEL_SECTION_MODULE,
  ...Object.fromEntries(PUBLISHED_DASHBOARD_SECTIONS.map((c) => [c.id, c.module])),
} as Record<SectionId, string | null>

/** Default widths of every section. */
export const DEFAULT_SECTION_WIDTH: Record<SectionId, SectionWidth> = {
  ...KERNEL_SECTION_WIDTH,
  ...Object.fromEntries(PUBLISHED_DASHBOARD_SECTIONS.map((c) => [c.id, c.width])),
} as Record<SectionId, SectionWidth>

/** widths: only the sections the person sized; the rest use DEFAULT_SECTION_WIDTH. Saved choices from before widths have none. */
export type SectionPrefs = { hidden: SectionId[]; order: SectionId[]; widths?: Partial<Record<SectionId, SectionWidth>> }
export const DEFAULT_SECTION_PREFS: SectionPrefs = { hidden: [], order: [] }

/** The query parameter that names the section a link lands on (wish 2552fdd6): the dashboard scrolls it into view. */
export const SECTION_FOCUS_PARAM = SDK_SECTION_FOCUS_PARAM

/** A link to one dashboard section: notifications whose content lives on the dashboard (the daily recap) open here, not at the bare top. */
export const dashboardSectionHref = (id: SectionId): string => sdkDashboardSectionHref(id)

export const isSection = (value: unknown): value is SectionId => (DASHBOARD_SECTIONS as readonly unknown[]).includes(value)

function parseList(value: unknown, what: string): { ok: true; list: SectionId[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: `${what} must be a list of sections` }
  const unknown = value.find((v) => !isSection(v))
  if (unknown !== undefined) return { ok: false, error: `unknown dashboard section ${JSON.stringify(unknown)}` }
  const twice = value.find((v, i) => value.indexOf(v) !== i)
  if (twice !== undefined) return { ok: false, error: `${what} names ${JSON.stringify(twice)} twice` }
  return { ok: true, list: value as SectionId[] }
}

export function parseSectionPrefs(value: unknown): { ok: true; prefs: SectionPrefs } | { ok: false; error: string } {
  if (typeof value !== 'object' || value === null) return { ok: false, error: 'sections must be { hidden, order }' }
  const v = value as { hidden?: unknown; order?: unknown; widths?: unknown }
  const hidden = parseList(v.hidden, 'hidden')
  if (!hidden.ok) return hidden
  const order = parseList(v.order, 'order')
  if (!order.ok) return order
  if (v.widths === undefined) return { ok: true, prefs: { hidden: hidden.list, order: order.list } }
  const widths = parseWidths(v.widths)
  if (!widths.ok) return widths
  return { ok: true, prefs: { hidden: hidden.list, order: order.list, widths: widths.widths } }
}

function parseWidths(value: unknown): { ok: true; widths: Partial<Record<SectionId, SectionWidth>> } | { ok: false; error: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, error: 'widths must be { section: full | half | quarter }' }
  for (const [id, width] of Object.entries(value)) {
    if (!isSection(id)) return { ok: false, error: `unknown dashboard section ${JSON.stringify(id)}` }
    if (!(SECTION_WIDTHS as readonly unknown[]).includes(width)) return { ok: false, error: `width of ${id} must be full, half or quarter, not ${JSON.stringify(width)}` }
  }
  return { ok: true, widths: value as Partial<Record<SectionId, SectionWidth>> }
}

export const sectionWidth = (prefs: SectionPrefs, id: SectionId): SectionWidth => prefs.widths?.[id] ?? DEFAULT_SECTION_WIDTH[id]

/**
 * The tracks the dashboard's grid is cut into: 12, so a row of one, two, three or four sections
 * always fills it exactly (owner 2026-12-21: an empty column looks unfinished, broken).
 */
export const SECTION_TRACKS = 12

/** A width in columns: two columns (a half is the whole row there) or four. */
const COLUMNS_OF: Record<2 | 4, Record<SectionWidth, number>> = {
  2: { full: 2, half: 2, quarter: 1 },
  4: { full: 4, half: 2, quarter: 1 },
}

/**
 * Each shown section's span in SECTION_TRACKS tracks, for a grid of `columns` columns. The
 * sections fill rows in order by their widths; a row that is not full (two quarters, a half and a
 * quarter, a lone half) stretches its sections in proportion, so every row ends at the right edge
 * and no column is ever left empty. Structure only: widths and order decide, nothing else.
 */
export function sectionSpans(shown: readonly SectionId[], widthOf: (id: SectionId) => SectionWidth, columns: 2 | 4): Record<string, number> {
  const rows: { id: SectionId; cols: number }[][] = []
  let row: { id: SectionId; cols: number }[] = []
  let used = 0
  for (const id of shown) {
    const cols = COLUMNS_OF[columns][widthOf(id)]
    if (row.length > 0 && used + cols > columns) {
      rows.push(row)
      row = []
      used = 0
    }
    row.push({ id, cols })
    used += cols
  }
  if (row.length > 0) rows.push(row)
  const spans: Record<string, number> = {}
  for (const r of rows) {
    // A row holds 1–4 columns, and each of 1, 2, 3, 4 divides 12: the spans are whole tracks.
    const total = r.reduce((n, s) => n + s.cols, 0)
    for (const s of r) spans[s.id] = (s.cols * SECTION_TRACKS) / total
  }
  return spans
}

/** The full order after dropping `id` right before `before` (null = at the end) — drag and drop. */
export function placeSection(prefs: SectionPrefs, id: SectionId, before: SectionId | null): SectionId[] {
  const order = sectionLayout(prefs).map((s) => s.id)
  if (id === before) return order
  const rest = order.filter((s) => s !== id)
  const at = before === null ? rest.length : rest.indexOf(before)
  rest.splice(at, 0, id)
  return rest
}

/** Every section in the person's order (saved order first, the rest in the default order), hidden ones marked. */
export function sectionLayout(prefs: SectionPrefs): { id: SectionId; hidden: boolean }[] {
  const ordered = [...prefs.order, ...DASHBOARD_SECTIONS.filter((id) => !prefs.order.includes(id))]
  return ordered.map((id) => ({ id, hidden: prefs.hidden.includes(id) }))
}

/**
 * The full order after moving one section a step up (-1) or down (+1), past the next section in
 * `among` (the ones the person sees; default all), so a step is always a visible one.
 */
export function moveSection(prefs: SectionPrefs, id: SectionId, step: -1 | 1, among: readonly SectionId[] = DASHBOARD_SECTIONS): SectionId[] {
  const order = sectionLayout(prefs).map((s) => s.id)
  const from = order.indexOf(id)
  let to = from + step
  while (to >= 0 && to < order.length && !among.includes(order[to])) to += step
  if (to < 0 || to >= order.length) return order
  ;[order[from], order[to]] = [order[to], order[from]]
  return order
}
