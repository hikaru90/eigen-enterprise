import type { ConnectHubStore, CountKind, RelayHandoff, RelayState } from './store'

/** In-memory ConnectHubStore for unit tests (same semantics as the DB store). */
export function memoryConnectHubStore(): ConnectHubStore & {
  states: Map<string, RelayState>
  handoffs: Map<string, RelayHandoff>
  daily: Map<string, number>
} {
  const states = new Map<string, RelayState>()
  const handoffs = new Map<string, RelayHandoff>()
  const daily = new Map<string, number>()
  return {
    states,
    handoffs,
    daily,
    async insertState(row) {
      if (states.has(row.id)) throw new Error(`connect_hub_state ${row.id} exists`)
      states.set(row.id, { ...row, scopes: [...row.scopes] })
    },
    async takeState(id) {
      const row = states.get(id) ?? null
      states.delete(id)
      return row
    },
    async insertHandoff(row) {
      if (handoffs.has(row.id)) throw new Error(`connect_hub_handoff ${row.id} exists`)
      handoffs.set(row.id, { ...row })
    },
    async takeHandoff(id, installId, now) {
      const row = handoffs.get(id)
      if (!row || row.installId !== installId || row.expiresAt.getTime() <= now.getTime()) return null
      handoffs.delete(id)
      return row
    },
    async sweep(now) {
      let s = 0
      let h = 0
      for (const [id, r] of states)
        if (r.expiresAt.getTime() <= now.getTime()) {
          states.delete(id)
          s++
        }
      for (const [id, r] of handoffs)
        if (r.expiresAt.getTime() <= now.getTime()) {
          handoffs.delete(id)
          h++
        }
      return { states: s, handoffs: h }
    },
    async count(day, kind) {
      daily.set(`${day}/${kind}`, (daily.get(`${day}/${kind}`) ?? 0) + 1)
    },
    async counts(day) {
      const n = (k: CountKind) => daily.get(`${day}/${k}`) ?? 0
      return { start: n('start'), redeem: n('redeem'), refresh: n('refresh'), failure: n('failure') }
    },
  }
}
