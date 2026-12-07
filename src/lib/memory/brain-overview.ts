import { m } from '$lib/paraglide/messages.js'

/**
 * Company brain › Overview's labels and colours (owner, 2026-12-04), shared by its table and maps.
 * Colours are the website's tones (layout.css), in small doses on neutral ground.
 */

const TONES = ['var(--tone-blue)', 'var(--tone-coral)', 'var(--tone-yellow)', 'var(--tone-green)', 'var(--tone-taupe)', 'var(--tone-grey)', 'var(--tone-charcoal)'] as const

/** One colour per reporting module, stable across the page (known modules first, then by name). */
const MODULE_ORDER = ['drive', 'messages', 'memory', 'website', 'brain'] as const

export function moduleColor(moduleId: string): string {
  const known = (MODULE_ORDER as readonly string[]).indexOf(moduleId)
  if (known >= 0) return TONES[known]!
  let h = 0
  for (const ch of moduleId) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return TONES[h % TONES.length]!
}

/** The wiki's points on the embedding map, and entities: the page's ink and grey. */
export const WIKI_COLOR = 'var(--foreground)'
export const ENTITY_COLOR = 'var(--tone-grey)'

const ENTITY_KIND_COLORS: Record<string, string> = {
  person: 'var(--tone-blue)',
  project: 'var(--tone-coral)',
  organisation: 'var(--tone-taupe)',
  product: 'var(--tone-green)',
  role: 'var(--tone-yellow)',
}

export function entityKindColor(kind: string): string {
  return ENTITY_KIND_COLORS[kind] ?? 'var(--tone-grey)'
}

/** Whether a kind has its own colour (the rest share the grey, and one legend entry). */
export function hasOwnKindColor(kind: string): boolean {
  return kind in ENTITY_KIND_COLORS
}

const ENTITY_KIND_LABELS: Record<string, () => string> = {
  person: m.brain_kind_person,
  project: m.brain_kind_project,
  organisation: m.brain_kind_organisation,
  deal: m.brain_kind_deal,
  artifact: m.brain_kind_artifact,
  decision: m.brain_kind_decision,
  commitment: m.brain_kind_commitment,
  product: m.brain_kind_product,
  role: m.brain_kind_role,
}

export function entityKindLabel(kind: string): string {
  return ENTITY_KIND_LABELS[kind]?.() ?? kind
}

const SOURCE_KIND_LABELS: Record<string, () => string> = {
  document: m.brain_source_kind_document,
  project: m.brain_source_kind_project,
  correction: m.brain_source_kind_correction,
  page: m.brain_source_kind_page,
  doc: m.brain_source_kind_doc,
  file: m.brain_source_kind_file,
  message: m.brain_source_kind_message,
}

export function sourceKindLabel(kind: string): string {
  return SOURCE_KIND_LABELS[kind]?.() ?? kind
}

/** A module's display name: its manifest's name; wiki corrections report as the company brain. */
export function moduleLabel(moduleId: string, names: Record<string, string | null>): string {
  return names[moduleId] ?? (moduleId === 'brain' ? m.brain_title() : moduleId)
}

/** count / total as a whole percent (0 when there is nothing). */
export function percent(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0
}
