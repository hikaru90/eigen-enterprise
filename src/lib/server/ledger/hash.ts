import { createHash } from 'node:crypto'
import { canonicalJson } from './canonical'
import type { ActorSnapshot } from './types'

/** The prev_hash of seq 1. */
export const GENESIS = '0'.repeat(64)

export type HashedFields = {
  ledger: string
  seq: number
  /** ISO 8601 with milliseconds (Date.toISOString()). */
  at: string
  actor: ActorSnapshot
  kind: string
  subjectId: string | null
  payload: unknown
}

/** sha256(prevHash ‖ '\n' ‖ canonical(event)) as lowercase hex. */
export function eventHash(prevHash: string, e: HashedFields): string {
  const body = canonicalJson({
    ledger: e.ledger,
    seq: e.seq,
    at: e.at,
    actor: e.actor,
    kind: e.kind,
    subjectId: e.subjectId,
    payload: e.payload,
  })
  return createHash('sha256').update(`${prevHash}\n${body}`, 'utf8').digest('hex')
}
