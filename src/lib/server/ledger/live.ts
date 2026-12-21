import { sql } from 'drizzle-orm'
import type { LedgerPort } from '$lib/kernel/ledger-tools'
import { getUserRole } from '$lib/server/auth/user-role'
import { companyDb } from '$lib/server/db'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { GENESIS } from './hash'
import { LEDGER_NAMES } from './types'
import { verifyLedger } from './verify'

/** The ledger audit reads over the company database (kernel tables, no RLS). */
export const liveLedgerPort: LedgerPort = {
  canAudit: async (userId) => {
    const role = await getUserRole(userId)
    return role === 'owner' || role === 'admin'
  },
  heads: async () => {
    const rows = rowsFromDbExecute<{ ledger: string; seq: string | number; hash: string; updated_at: Date | string }>(
      await companyDb().execute(sql`SELECT ledger, seq, hash, updated_at FROM ledger_heads`),
    )
    const byName = new Map(rows.map((r) => [r.ledger, r]))
    return LEDGER_NAMES.map((ledger) => {
      const r = byName.get(ledger)
      return r
        ? { ledger, seq: Number(r.seq), hash: r.hash, updatedAt: new Date(r.updated_at).toISOString() }
        : { ledger, seq: 0, hash: GENESIS, updatedAt: null }
    })
  },
  verify: async (ledger) => ({ ledger, ...(await verifyLedger(companyDb(), ledger)) }),
}
