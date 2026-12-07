import type { CheckItem, CheckResult } from './checks'
import type { OpenStatus, SecurityCheckId, SecurityEvent, SecurityStatus } from '$lib/security/types'

/**
 * What one run changes about a check: when a finding appeared or is no longer open, whether an
 * admin's "that's on purpose" still covers it, and whether admins hear about it.
 * - `unknown` changes nothing about an open finding: a source that fails for a day neither
 *   resolves it nor announces it again when it is back.
 * - Accepting covers what was there: a new person, key or host, or a worse status, opens it again.
 * - A critical finding is announced once per thing found, until it is resolved.
 */
export type CheckState = {
  checkId: SecurityCheckId
  status: SecurityStatus
  code: string
  params: Record<string, string | number>
  items: CheckItem[]
  checkedAt: Date
  openStatus: OpenStatus | null
  openKeys: string[]
  openSince: Date | null
  acceptedAt: Date | null
  acceptedBy: string | null
  acceptedNote: string | null
  notifiedKeys: string[]
  notifiedAt: Date | null
}

export type StateChange = { state: CheckState; events: Array<{ event: SecurityEvent; status: OpenStatus }>; announce: boolean }

const keysOf = (r: CheckResult) => [r.code, ...r.items.map((i) => i.key)]
const criticalKeysOf = (r: CheckResult) => {
  const items = r.items.filter((i) => i.status === 'critical').map((i) => i.key)
  return items.length ? items : [r.code]
}
const covers = (known: readonly string[], keys: readonly string[]) => keys.every((k) => known.includes(k))

export function settle(prev: CheckState | null, r: CheckResult, now: Date): StateChange {
  const { id, ...result } = r
  const base: CheckState = {
    openStatus: null,
    openKeys: [],
    openSince: null,
    acceptedAt: null,
    acceptedBy: null,
    acceptedNote: null,
    notifiedKeys: [],
    notifiedAt: null,
    ...prev,
    ...result,
    checkId: id,
    checkedAt: now,
  }
  if (r.status === 'unknown') return { state: base, events: [], announce: false }
  const was = prev?.openStatus ?? null
  if (r.status === 'ok') {
    return {
      state: { ...base, openStatus: null, openKeys: [], openSince: null, acceptedAt: null, acceptedBy: null, acceptedNote: null, notifiedKeys: [], notifiedAt: null },
      events: was ? [{ event: 'resolved', status: was }] : [],
      announce: false,
    }
  }
  const keys = keysOf(r)
  const events: StateChange['events'] = []
  const worse = was === 'attention' && r.status === 'critical'
  const state: CheckState = { ...base, openStatus: r.status, openKeys: keys, openSince: base.openSince ?? now }
  if (!was) events.push({ event: 'appeared', status: r.status })
  else if (worse) events.push({ event: 'worse', status: r.status })
  if (state.acceptedAt) {
    if (worse || !covers(prev!.openKeys, keys)) {
      Object.assign(state, { acceptedAt: null, acceptedBy: null, acceptedNote: null })
      if (!worse) events.push({ event: 'changed', status: r.status })
    } else {
      // What was accepted stays the measure: something that went away and comes back is still covered.
      state.openKeys = prev!.openKeys
    }
  }
  const critical = r.status === 'critical' ? criticalKeysOf(r) : []
  const announce = critical.length > 0 && !state.acceptedAt && !covers(state.notifiedKeys, critical)
  if (announce) {
    state.notifiedKeys = [...new Set([...state.notifiedKeys, ...critical])]
    state.notifiedAt = now
  }
  return { state, events, announce }
}
