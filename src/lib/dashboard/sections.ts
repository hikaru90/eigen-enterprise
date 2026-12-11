/**
 * The dashboard's sections (wish 57d4249f, "the dashboard is the person's inbox"): one per
 * sidebar entry, each shown only while its module is active. A person hides/shows and reorders
 * them (dashboard.set_sections); the choice is kept per user (user_preference.dashboard_sections).
 * Shared by the server (validation, the registry tools) and the dashboard.
 */

/** The default order: Company brain first, even over Needs you (owner wish), then the module sections in sidebar order. */
export const DASHBOARD_SECTIONS = ['brain', 'needs_you', 'recap', 'messages', 'coworkers', 'calls', 'today', 'email', 'drive', 'security'] as const
export type SectionId = (typeof DASHBOARD_SECTIONS)[number]

/** The module a section reads from; null = the kernel's own (Needs you gathers from every module; Security is the owner's and admins'). */
export const SECTION_MODULE: Record<SectionId, string | null> = {
  needs_you: null,
  messages: 'messages',
  coworkers: 'coworkers',
  calls: 'calls',
  today: 'calendar',
  email: 'email',
  drive: 'drive',
  brain: 'memory',
  recap: 'recap',
  security: null,
}

/** How wide a section sits in the dashboard's 4-column grid (wish 2508e9b0); narrow screens show every section full width. */
export const SECTION_WIDTHS = ['full', 'half', 'quarter'] as const
export type SectionWidth = (typeof SECTION_WIDTHS)[number]

/** Default widths: the Company brain full (owner wish); lists half; the small glance sections (calls, today, security) a quarter. */
export const DEFAULT_SECTION_WIDTH: Record<SectionId, SectionWidth> = {
  brain: 'full',
  needs_you: 'half',
  recap: 'half',
  messages: 'half',
  coworkers: 'half',
  calls: 'quarter',
  today: 'quarter',
  email: 'half',
  drive: 'half',
  security: 'quarter',
}

/** widths: only the sections the person sized; the rest use DEFAULT_SECTION_WIDTH. Saved choices from before widths have none. */
export type SectionPrefs = { hidden: SectionId[]; order: SectionId[]; widths?: Partial<Record<SectionId, SectionWidth>> }
export const DEFAULT_SECTION_PREFS: SectionPrefs = { hidden: [], order: [] }

/** The query parameter that names the section a link lands on (wish 2552fdd6): the dashboard scrolls it into view. */
export const SECTION_FOCUS_PARAM = 'section'

/** A link to one dashboard section: notifications whose content lives on the dashboard (the daily recap) open here, not at the bare top. */
export const dashboardSectionHref = (id: SectionId): string => `/?${SECTION_FOCUS_PARAM}=${id}`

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
