export const LEDGER_NAMES = ['archive', 'journal', 'invoices'] as const
export type LedgerName = (typeof LEDGER_NAMES)[number]

export const ACTOR_KINDS = ['human', 'coworker', 'agent', 'service', 'system', 'auditor'] as const

/** Who appended, as they were at that time (no FK to user: member removal must not erase it, C8). */
export type ActorSnapshot = { id: string; kind: (typeof ACTOR_KINDS)[number]; name: string }

export type LedgerEvent = {
  ledger: LedgerName
  seq: number
  at: Date
  actor: ActorSnapshot
  kind: string
  subjectId: string | null
  payload: unknown
  prevHash: string
  hash: string
}
