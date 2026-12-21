import { sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { canonicalJson } from './canonical'
import { eventHash, GENESIS } from './hash'
import type { ActorSnapshot, LedgerEvent, LedgerName } from './types'

export type AppendInput = {
  ledger: LedgerName
  actor: ActorSnapshot
  kind: string
  subjectId?: string | null
  payload: unknown
}

/**
 * Appends one event to `ledger` in one transaction (a savepoint when `db` is already a
 * transaction handle, so callers can append inside their own). The head row is locked
 * FOR UPDATE, which serialises appenders; seq = head.seq + 1, and a rollback rolls back both
 * the event and the head, so numbering stays gap-free (plan/phase-business-ledger.md §4.1).
 */
export async function appendLedgerEvent(db: AppDatabase, input: AppendInput): Promise<LedgerEvent> {
  // Throws on anything without one exact JSON form before touching the database.
  const payloadJson = canonicalJson(input.payload)
  const actorJson = canonicalJson(input.actor)
  const subjectId = input.subjectId ?? null
  return db.transaction(async (tx) => {
    await tx.execute(sql`INSERT INTO ledger_heads (ledger, seq, hash) VALUES (${input.ledger}, 0, ${GENESIS}) ON CONFLICT DO NOTHING`)
    const [head] = rowsFromDbExecute<{ seq: string | number; hash: string }>(
      await tx.execute(sql`SELECT seq, hash FROM ledger_heads WHERE ledger = ${input.ledger} FOR UPDATE`),
    )
    if (!head) throw new Error(`ledger ${input.ledger}: head row missing after insert`)
    const seq = Number(head.seq) + 1
    // Milliseconds only: timestamptz keeps them exactly, so verify recomputes the same ISO string.
    const at = new Date(Math.trunc(Date.now()))
    const hash = eventHash(head.hash, {
      ledger: input.ledger,
      seq,
      at: at.toISOString(),
      actor: input.actor,
      kind: input.kind,
      subjectId,
      payload: input.payload,
    })
    await tx.execute(sql`
      INSERT INTO ledger_events (ledger, seq, at, actor, kind, subject_id, payload, prev_hash, hash)
      VALUES (${input.ledger}, ${seq}, ${at.toISOString()}::timestamptz, ${actorJson}::jsonb, ${input.kind},
              ${subjectId}, ${payloadJson}::jsonb, ${head.hash}, ${hash})`)
    await tx.execute(sql`UPDATE ledger_heads SET seq = ${seq}, hash = ${hash}, updated_at = now() WHERE ledger = ${input.ledger}`)
    return { ledger: input.ledger, seq, at, actor: input.actor, kind: input.kind, subjectId, payload: input.payload, prevHash: head.hash, hash }
  })
}
