import { m } from '$lib/paraglide/messages.js'
import type { TimelineDateRangeValue } from './timeline-date-range'

export const DEFAULT_PROJECTS_DATE_RANGE: TimelineDateRangeValue = {
  from: null,
  to: null,
  includeUndated: true,
  /** Read in the current locale each time (a Paraglide getter); spreads copy the reader's words. */
  get label() {
    return m.memory_timeline_range_all_time()
  },
}

function parseIsoOrNull(raw: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const ms = Date.parse(trimmed)
  if (Number.isNaN(ms)) return null
  return new Date(ms).toISOString()
}

function fallbackLabel(from: string | null, to: string | null): string {
  if (from && to) return `${from.slice(0, 10)} – ${to.slice(0, 10)}`
  if (from) return m.memory_projects_range_from({ date: from.slice(0, 10) })
  if (to) return m.memory_projects_range_until({ date: to.slice(0, 10) })
  return DEFAULT_PROJECTS_DATE_RANGE.label
}

/** Parses the Projects page's top-right datepicker URL state. Absent/invalid = All time. */
export function parseProjectsDateRange(params: URLSearchParams): TimelineDateRangeValue {
  const from = parseIsoOrNull(params.get('from'))
  const to = parseIsoOrNull(params.get('to'))
  if (!from && !to) return { ...DEFAULT_PROJECTS_DATE_RANGE }
  const undatedRaw = params.get('undated')
  const includeUndated = undatedRaw === null ? false : undatedRaw === '1' || undatedRaw === 'true'
  const label = params.get('rangeLabel')?.trim() || fallbackLabel(from, to)
  return { from, to, includeUndated, label }
}

/** Writes the Projects page's top-right datepicker state to URLSearchParams (All time stays clean). */
export function applyProjectsDateRangeParams(
  params: URLSearchParams,
  range: TimelineDateRangeValue,
): void {
  if (!range.from && !range.to) {
    params.delete('from')
    params.delete('to')
    params.delete('undated')
    params.delete('rangeLabel')
    return
  }
  if (range.from) params.set('from', range.from)
  else params.delete('from')
  if (range.to) params.set('to', range.to)
  else params.delete('to')
  params.set('undated', range.includeUndated ? '1' : '0')
  params.set('rangeLabel', range.label)
}

/** Stable key for remounting/re-seeding range-scoped views when the datepicker changes. */
export function projectsDateRangeKey(range: Pick<TimelineDateRangeValue, 'from' | 'to' | 'includeUndated'>): string {
  return `${range.from ?? ''}|${range.to ?? ''}|${range.includeUndated ? '1' : '0'}`
}
