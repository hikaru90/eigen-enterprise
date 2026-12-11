import type { OAuthProviderId } from '../../contracts/sdk/official'

/** The relay's store (migration 0267, plan/phase-connect-relay.md R1). Sealed values only; nothing outlives minutes. */

export type RelayState = {
  id: string
  installId: string
  provider: OAuthProviderId
  scopes: string[]
  returnTo: string
  verifierSealed: string
  expiresAt: Date
}

export type RelayHandoff = {
  id: string
  installId: string
  provider: OAuthProviderId
  payloadSealed: string
  expiresAt: Date
}

export const COUNT_KINDS = ['start', 'redeem', 'refresh', 'failure'] as const
export type CountKind = (typeof COUNT_KINDS)[number]

export type ConnectHubStore = {
  insertState(row: RelayState): Promise<void>
  /** Deletes the state and returns it (any age: the caller checks expiry); null when unknown. Single use. */
  takeState(id: string): Promise<RelayState | null>
  insertHandoff(row: RelayHandoff): Promise<void>
  /** Deletes and returns the handoff only when it belongs to `installId` and has not expired at `now`. */
  takeHandoff(id: string, installId: string, now: Date): Promise<RelayHandoff | null>
  /** Deletes every state and handoff expired at `now`. */
  sweep(now: Date): Promise<{ states: number; handoffs: number }>
  count(day: string, kind: CountKind): Promise<void>
  counts(day: string): Promise<Record<CountKind, number>>
}
