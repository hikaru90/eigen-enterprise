import type { CheckResult } from './checks'
import { describe, expect, it } from 'vitest'
import { settle, type CheckState } from './state'
import { daysAgo, NOW } from './test-fixtures'

const result = (status: CheckResult['status'], keys: string[] = [], itemStatus: 'critical' | 'attention' = 'attention'): CheckResult => ({
  id: 'certificates',
  status,
  code: status === 'ok' || status === 'unknown' ? status : 'found',
  params: {},
  items: keys.map((key) => ({ key, label: key, status: status === 'critical' ? 'critical' : itemStatus })),
})
const accept = (s: CheckState): CheckState => ({ ...s, acceptedAt: NOW, acceptedBy: 'ana', acceptedNote: 'on purpose' })

/** Runs results one after another; answers each change. */
function runs(...results: CheckResult[]) {
  let state: CheckState | null = null
  return results.map((r, i) => {
    const change = settle(state, r, daysAgo(results.length - i))
    state = change.state
    return change
  })
}

describe('settle', () => {
  it('a finding appears once, keeps since when it is open, and is resolved once', () => {
    const [a, b, c, d] = runs(result('attention', ['x']), result('attention', ['x']), result('ok'), result('ok'))
    expect(a!.events).toEqual([{ event: 'appeared', status: 'attention' }])
    expect(b!.events).toEqual([])
    expect(b!.state.openSince).toEqual(a!.state.openSince)
    expect(c!.events).toEqual([{ event: 'resolved', status: 'attention' }])
    expect(c!.state).toMatchObject({ openStatus: null, openSince: null })
    expect(d!.events).toEqual([])
  })

  it('a critical finding is announced once, not daily', () => {
    expect(runs(result('critical', ['x']), result('critical', ['x']), result('critical', ['x'])).map((c) => c.announce)).toEqual([true, false, false])
  })

  it('could not check neither resolves a finding nor announces it again', () => {
    const [, gap, back] = runs(result('critical', ['x']), result('unknown'), result('critical', ['x']))
    expect(gap!.events).toEqual([])
    expect(gap!.state).toMatchObject({ status: 'unknown', openStatus: 'critical' })
    expect(back).toMatchObject({ events: [], announce: false })
  })

  it('another critical thing is announced; one that only needs attention never is; after being resolved it is new', () => {
    expect(runs(result('critical', ['x']), result('critical', ['x', 'y'])).map((c) => c.announce)).toEqual([true, true])
    expect(runs(result('attention', ['x']))[0]!.announce).toBe(false)
    expect(runs(result('critical', ['x']), result('ok'), result('critical', ['x'])).map((c) => c.announce)).toEqual([true, false, true])
  })

  it('getting critical is its own event and is announced', () => {
    expect(runs(result('attention', ['x']), result('critical', ['x']))[1]).toMatchObject({ events: [{ event: 'worse', status: 'critical' }], announce: true })
  })

  it('accepted covers what was there, also when some of it goes and comes back', () => {
    const accepted = accept(settle(null, result('attention', ['x', 'y']), NOW).state)
    const less = settle(accepted, result('attention', ['x']), NOW)
    expect(less.state.acceptedBy).toBe('ana')
    expect(settle(less.state, result('attention', ['x', 'y']), NOW)).toMatchObject({ events: [], state: { acceptedBy: 'ana' } })
  })

  it('something new or worse opens an accepted finding again', () => {
    const accepted = accept(settle(null, result('attention', ['x']), NOW).state)
    expect(settle(accepted, result('attention', ['x', 'new']), NOW)).toMatchObject({ events: [{ event: 'changed' }], state: { acceptedAt: null, acceptedNote: null } })
    expect(settle(accepted, result('critical', ['x']), NOW)).toMatchObject({ events: [{ event: 'worse' }], announce: true, state: { acceptedAt: null } })
  })

  it('an accepted critical finding is not announced; resolving ends the acceptance', () => {
    const accepted = { ...accept(settle(null, result('critical', ['x']), NOW).state), notifiedKeys: [] }
    expect(settle(accepted, result('critical', ['x']), NOW).announce).toBe(false)
    expect(settle(accepted, result('ok'), NOW).state.acceptedAt).toBeNull()
  })
})
