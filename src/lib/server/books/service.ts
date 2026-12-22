import { sql } from 'drizzle-orm'
import type { BooksActor, BooksEntry, HostBooks } from 'eigen-sdk/official'
import { archiveAmend, archiveGet, archivePut, archiveReadBlob, archiveVoid, type ArchiveDeps } from '$lib/server/archive/service'
import { ArchiveError, type ActorSnapshot } from '$lib/server/archive/types'
import type { AppDatabase } from '$lib/server/db/context'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { appendLedgerEvent } from '$lib/server/ledger/append'
import { GENESIS } from '$lib/server/ledger/hash'

/**
 * What a bookkeeping module hands to the core (`ctx.books`, contracts/sdk/official/books.ts): entries
 * for the tamper-proof ledger and files for the sealed archive, each as the person who did it.
 */

/**
 * The official modules that keep the company's books, and the ledgers they write. Their data must be
 * kept (§ 147 AO), so a removed one's tables cannot be deleted once it wrote to its ledgers
 * (kernel.module_data_delete).
 */
export const BOOKKEEPING_MODULES: Readonly<Record<string, readonly BooksEntry['ledger'][]>> = {
  'business-ledger': ['invoices', 'journal'],
}

const human = (a: BooksActor): ActorSnapshot => ({ id: a.id, kind: 'human', name: a.name })
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

function ledgersOf(moduleId: string): readonly BooksEntry['ledger'][] {
  const ledgers = Object.hasOwn(BOOKKEEPING_MODULES, moduleId) ? BOOKKEEPING_MODULES[moduleId] : undefined
  if (!ledgers) throw new Error(`module ${moduleId} is not a bookkeeping module: it cannot use ctx.books`)
  return ledgers
}

/** Appends the entry unless its id is already in the ledger; either way the entry's place in it. */
export async function appendEntryOnce(db: AppDatabase, entry: BooksEntry): Promise<{ seq: number }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as AppDatabase
    // The head's lock first: two senders of the same entry take turns, so the second one finds it.
    await tx.execute(sql`INSERT INTO ledger_heads (ledger, seq, hash) VALUES (${entry.ledger}, 0, ${GENESIS}) ON CONFLICT DO NOTHING`)
    await tx.execute(sql`SELECT seq FROM ledger_heads WHERE ledger = ${entry.ledger} FOR UPDATE`)
    const [have] = rowsFromDbExecute<{ seq: string | number }>(
      await tx.execute(sql`SELECT seq FROM ledger_events WHERE ledger = ${entry.ledger}
        AND ${entry.subjectId === null ? sql`subject_id IS NULL` : sql`subject_id = ${entry.subjectId}`} AND payload -> 'entry' ->> 'id' = ${entry.id}`),
    )
    if (have) return { seq: Number(have.seq) }
    const e = await appendLedgerEvent(tx, {
      ledger: entry.ledger,
      actor: human(entry.actor),
      kind: entry.kind,
      subjectId: entry.subjectId,
      payload: plain({ ...entry.payload, entry: { id: entry.id, at: entry.at } }),
    })
    return { seq: e.seq }
  })
}

/** Whether this module wrote anything that belongs to a record (an invoice, a booking) into its ledgers. */
export async function keepsBooks(db: AppDatabase, moduleId: string): Promise<boolean> {
  if (!Object.hasOwn(BOOKKEEPING_MODULES, moduleId)) return false
  const ledgers = sql.join(BOOKKEEPING_MODULES[moduleId]!.map((l) => sql`${l}`), sql`, `)
  const [r] = rowsFromDbExecute<{ yes: boolean }>(
    await db.execute(sql`SELECT EXISTS (SELECT 1 FROM ledger_events WHERE ledger IN (${ledgers}) AND subject_id IS NOT NULL) AS yes`),
  )
  return r?.yes === true
}

export type BooksDeps = {
  archive: () => ArchiveDeps
  member: (userId: string) => Promise<{ name: string; admin: boolean } | null>
}

export function hostBooks(deps: BooksDeps): HostBooks {
  return {
    person: async (moduleId, userId) => {
      ledgersOf(moduleId)
      const m = await deps.member(userId)
      return m ? { id: userId, name: m.name, admin: m.admin } : null
    },
    append: async (moduleId, entry) => {
      if (!ledgersOf(moduleId).includes(entry.ledger)) throw new Error(`module ${moduleId} does not write the ledger "${entry.ledger}"`)
      return appendEntryOnce(deps.archive().db, entry)
    },
    put: async (moduleId, actor, input) => {
      ledgersOf(moduleId)
      const d = deps.archive()
      const r = await archivePut(d, human(actor), {
        bytes: input.bytes,
        filename: input.filename,
        mime: input.mime,
        source: { kind: 'accounting', ref: input.ref },
        retentionClass: input.retentionClass,
        evidence: { by: 'person', userId: actor.id },
        metadata: input.metadata,
        receivedAt: new Date(input.receivedAt),
      })
      const source = r.existing ? (await archiveGet(d, r.documentId)).document.source : null
      return { documentId: r.documentId, number: r.number, existing: r.existing, ref: source === null ? input.ref : source.kind === 'accounting' ? source.ref : null }
    },
    amend: async (moduleId, actor, documentId, metadata, reason) => {
      ledgersOf(moduleId)
      try {
        await archiveAmend(deps.archive(), human(actor), documentId, { metadata, reason })
      } catch (err) {
        // A person marked the document void in the meantime: what is known about it no longer changes.
        if (!(err instanceof ArchiveError && err.code === 'voided')) throw err
      }
    },
    void: async (moduleId, actor, documentId, reason) => {
      ledgersOf(moduleId)
      try {
        await archiveVoid(deps.archive(), human(actor), documentId, reason)
      } catch (err) {
        if (!(err instanceof ArchiveError && err.code === 'already')) throw err
      }
    },
    read: async (moduleId, documentId) => {
      ledgersOf(moduleId)
      try {
        return await archiveReadBlob(deps.archive(), documentId)
      } catch (err) {
        if (err instanceof ArchiveError && err.code === 'not_found') return null
        throw err
      }
    },
  }
}
