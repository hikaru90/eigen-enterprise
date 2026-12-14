import { describe, expect, it } from 'vitest'
import {
  applyProjectsDateRangeParams,
  DEFAULT_PROJECTS_DATE_RANGE,
  parseProjectsDateRange,
  projectsDateRangeKey,
} from './projects-date-range'

describe('projects-date-range URL state', () => {
  it('defaults to All time when params are absent or invalid', () => {
    expect(parseProjectsDateRange(new URLSearchParams())).toEqual(DEFAULT_PROJECTS_DATE_RANGE)
    expect(parseProjectsDateRange(new URLSearchParams('from=not-a-date&to=nope'))).toEqual(
      DEFAULT_PROJECTS_DATE_RANGE,
    )
  })

  it('round-trips a bounded range and clears params for All time', () => {
    const params = new URLSearchParams('view=kanban&who=u1')
    applyProjectsDateRangeParams(params, {
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-11T23:59:59.999Z',
      includeUndated: false,
      label: 'Last week',
    })
    expect(params.get('view')).toBe('kanban')
    expect(params.get('who')).toBe('u1')
    expect(parseProjectsDateRange(params)).toEqual({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-11T23:59:59.999Z',
      includeUndated: false,
      label: 'Last week',
    })

    applyProjectsDateRangeParams(params, DEFAULT_PROJECTS_DATE_RANGE)
    expect(params.toString()).toBe('view=kanban&who=u1')
  })

  it('builds a fallback label when rangeLabel is omitted and a stable key', () => {
    const parsed = parseProjectsDateRange(
      new URLSearchParams('from=2026-12-01T00:00:00.000Z&to=2026-12-10T23:59:59.999Z'),
    )
    expect(parsed.label).toBe('2026-12-01 – 2026-12-10')
    expect(projectsDateRangeKey(parsed)).toBe('2026-12-01T00:00:00.000Z|2026-12-10T23:59:59.999Z|0')
  })
})
