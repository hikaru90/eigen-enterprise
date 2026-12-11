import { describe, expect, it } from 'vitest'
import { upgradeRowsFrom } from './upgrades'

const R = 'eigenenterprise-0.5.48-aaaaaaaaaaaa'
const outcomes = [
  { id: 'e2', at: '2026-11-22T03:00:00.000Z', release: R, step: 'watching' as const, ok: false, rolledBack: true },
  { id: 'e1', at: '2026-11-21T03:00:00.000Z', release: R, step: 'done' as const, ok: true, rolledBack: false },
]

// The span such a row becomes (rolled_back at the step, on the release) is specced where spans are
// built: modules/traces/spans.spec.ts ("an upgrade row read after a cursor …").

describe('upgrade outcomes as trace rows (plan/traces-phone-home.md T5)', () => {
  it('reads after the cursor and before `until`, oldest first', () => {
    const rows = upgradeRowsFrom(outcomes, { at: new Date('2026-11-21T03:00:00.000Z'), id: 'e1' }, new Date('2026-11-23T00:00:00Z'), 10)
    expect(rows.map((r) => r.localId)).toEqual(['e2'])
    expect(rows[0]).toMatchObject({ source: 'upgrade', step: 'watching', ok: false, rolledBack: true, release: R, cursor: { id: 'e2' } })
  })
})
