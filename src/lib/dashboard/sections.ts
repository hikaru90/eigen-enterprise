/**
 * The dashboard's sections (wish 57d4249f, "the dashboard is the person's inbox"): one per
 * sidebar entry, each shown only while its module is active. A person hides/shows and reorders
 * them (dashboard.set_sections); the choice is kept per user (user_preference.dashboard_sections).
 * Shared by the server (validation, the registry tools) and the dashboard.
 */

/** The default order: Company brain first, even over Needs you (owner wish), then the module sections in sidebar order. */
export const DASHBOARD_SECTIONS = ['brain', 'needs_you', 'recap', 'messages', 'coworkers', 'calls', 'today', 'email', 'drive'] as const
export type SectionId = (typeof DASHBOARD_SECTIONS)[number]

/** The module a section reads from; null = always there (Needs you gathers from the kernel and every module). */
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
}

export type SectionPrefs = { hidden: SectionId[]; order: SectionId[] }
export const DEFAULT_SECTION_PREFS: SectionPrefs = { hidden: [], order: [] }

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
  const v = value as { hidden?: unknown; order?: unknown }
  const hidden = parseList(v.hidden, 'hidden')
  if (!hidden.ok) return hidden
  const order = parseList(v.order, 'order')
  if (!order.ok) return order
  return { ok: true, prefs: { hidden: hidden.list, order: order.list } }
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
