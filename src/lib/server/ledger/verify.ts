import { sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { eventHash, GENESIS } from './hash'
import type { ActorSnapshot, LedgerName } from './types'

export type VerifyResult =
  | { ok: true; count: number; headSeq: number; headHash: string }
  | { ok: false; count: number; firstBadSeq: number; reason: string }

const PAGE = 1000

type EventRow = {
  seq: string | number
  at: Date | string
  actor: ActorSnapshot
  kind: string
  subject_id: string | null
  payload: unknown
  prev_hash: string
  hash: string
}

/**
 * Walks `ledger` in seq order (pages of 1000): seq starts at 1 without gaps, every prev_hash
 * is the hash before it (GENESIS first), every hash recomputes, and ledger_heads names the
 * last event. A broken chain is reported, never thrown; only database errors throw.
 */
export async function verifyLedger(db: AppDatabase, ledger: LedgerName): Promise<VerifyResult> {
  let expectedSeq = 1
  let prevHash = GENESIS
  let count = 0
  for (;;) {
    const rows = rowsFromDbExecute<EventRow>(
      await db.execute(sql`
        SELECT seq, at, actor, kind, subject_id, payload, prev_hash, hash
        FROM ledger_events WHERE ledger = ${ledger} AND seq >= ${expectedSeq}
        ORDER BY seq LIMIT ${PAGE}`),
    )
    for (const r of rows) {
      const seq = Number(r.seq)
      if (seq !== expectedSeq) return { ok: false, count, firstBadSeq: expectedSeq, reason: `seq ${expectedSeq} is missing (next is ${seq})` }
      if (r.prev_hash !== prevHash) return { ok: false, count, firstBadSeq: seq, reason: 'prev_hash does not match the hash before it' }
      const recomputed = eventHash(prevHash, {
        ledger,
        seq,
        at: new Date(r.at).toISOString(),
        actor: r.actor,
        kind: r.kind,
        subjectId: r.subject_id,
        payload: r.payload,
      })
      if (recomputed !== r.hash) return { ok: false, count, firstBadSeq: seq, reason: 'hash does not match the event’s content' }
      prevHash = r.hash
      expectedSeq = seq + 1
      count++
    }
    if (rows.length < PAGE) break
  }

  const headSeq = count
  const [head] = rowsFromDbExecute<{ seq: string | number; hash: string }>(
    await db.execute(sql`SELECT seq, hash FROM ledger_heads WHERE ledger = ${ledger}`),
  )
  if (!head) {
    if (count === 0) return { ok: true, count: 0, headSeq: 0, headHash: GENESIS }
    return { ok: false, count, firstBadSeq: headSeq, reason: 'ledger_heads has no row for a ledger with events' }
  }
  if (Number(head.seq) !== headSeq || head.hash !== prevHash) {
    return { ok: false, count, firstBadSeq: Math.min(Number(head.seq), headSeq) + 1, reason: `ledger_heads (seq ${head.seq}) does not match the last event (seq ${headSeq})` }
  }
  return { ok: true, count, headSeq, headHash: prevHash }
}
