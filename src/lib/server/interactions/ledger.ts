import type { AppDatabase } from '$lib/server/db/context'
import * as store from './store'
import { isFreeMailDomain } from '../../../../contracts/sdk/official/brain-intake'
import { normalizeDomain } from '../../../../contracts/sdk/official/hostname'
import {
  INTERACTION_KINDS,
  INTERACTION_SUMMARY_MAX_KEYS,
  INTERACTION_SUMMARY_MAX_TERMS,
  normalizeInteractionAddress,
  parseInteractionReport,
  type InteractionDirection,
  type InteractionKeySummary,
  type InteractionKind,
  type InteractionPage,
  type InteractionQuery,
  type InteractionReport,
  type InteractionReportOptions,
  type InteractionReportResult,
  type InteractionSummary,
  type InteractionSummaryKey,
} from './types'

/**
 * The interaction ledger (plan/phase-crm.md §3.1): the core's door for what Email, Calendar and
 * Calls report (ctx.interactions) and what every member, the agent and the CRM read.
 *
 * - `report`: every report is validated first (a malformed one throws before anything is stored);
 *   a report whose member opted out is skipped; the rest are upserted per (module, source id) and
 *   each NEW row emits `interactions.recorded` (not a backfill's: what already happened wakes no
 *   one). Metadata only: the schema has no field for content.
 * - `withdraw`: the source is gone, so is its row.
 * - `setParticipation(userId, false)`: the member's own sources stay out from now on and what was
 *   stored of them is deleted. `true` again: reports are stored from now on (the caller queues the
 *   member's backfill so what their sources hold comes back).
 */

export type InteractionsRecorded = {
  id: string
  sourceModule: string
  kind: InteractionKind
  direction: InteractionDirection
  occurredAt: string
  addresses: string[]
}

/** What the ledger stores through (the DB store live, a fake in specs). */
export type LedgerStore = {
  upsert(moduleId: string, report: InteractionReport): Promise<{ id: string; inserted: boolean }>
  withdraw(moduleId: string, sourceIds: readonly string[]): Promise<number>
  deleteMember(userId: string): Promise<number>
  optedOutAmong(userIds: readonly string[]): Promise<Set<string>>
  setOptedOut(userId: string, out: boolean): Promise<boolean>
  list(filter: store.ListFilter): Promise<InteractionPage>
  summarize(addresses: string[], now: Date): Promise<InteractionSummary[]>
  /** One aggregate per key (checked by `queryKeys`); `exclude`: addresses that match no key. */
  summarizeKeys(keys: store.SummaryKeyQuery[], now: Date, exclude: readonly string[]): Promise<InteractionKeySummary[]>
}

export type LedgerDeps = {
  store: LedgerStore
  /** Emits `interactions.recorded` (kernel event). A failure is the caller's: the row is stored. */
  recorded: (event: InteractionsRecorded) => Promise<void>
  now?: () => Date
}

export function dbLedgerStore(db: () => Promise<AppDatabase> | AppDatabase): LedgerStore {
  return {
    upsert: async (m, r) => store.upsertInteraction(await db(), m, r),
    withdraw: async (m, ids) => store.withdrawInteractions(await db(), m, ids),
    deleteMember: async (u) => store.deleteMemberInteractions(await db(), u),
    optedOutAmong: async (ids) => store.optedOutAmong(await db(), ids),
    setOptedOut: async (u, out) => store.setOptedOut(await db(), u, out),
    list: async (f) => store.listInteractions(await db(), f),
    summarize: async (a, now) => store.summarize(await db(), a, now),
    summarizeKeys: async (k, now, exclude) => store.summarizeKeys(await db(), k, now, exclude),
  }
}

export const MAX_LIST_LIMIT = 200
export const DEFAULT_LIST_LIMIT = 50
/** Addresses per read: a CRM list view's page of records, not the whole address book. */
export const MAX_QUERY_ADDRESSES = 200

/** The asked addresses, normalised and unique; throws on one that is not an address or on none. */
export function queryAddresses(raw: readonly string[]): string[] {
  const out = new Set<string>()
  for (const a of raw) {
    const n = normalizeInteractionAddress(a)
    if (n === null) throw new InteractionQueryError(`"${a}" is not an email address.`)
    out.add(n)
  }
  if (out.size === 0) throw new InteractionQueryError('Name at least one address.')
  if (out.size > MAX_QUERY_ADDRESSES) throw new InteractionQueryError(`At most ${MAX_QUERY_ADDRESSES} addresses at once.`)
  return [...out]
}

/**
 * The asked keys, checked: each a non-empty key (unique, at most 200 characters) with at least one
 * address (normalised) or domain (its registrable domain; a free-mail domain is refused: it never
 * identifies an organisation). At most INTERACTION_SUMMARY_MAX_KEYS keys and
 * INTERACTION_SUMMARY_MAX_TERMS addresses and domains in all.
 */
export function queryKeys(raw: readonly InteractionSummaryKey[]): store.SummaryKeyQuery[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new InteractionQueryError('Name at least one key.')
  if (raw.length > INTERACTION_SUMMARY_MAX_KEYS) throw new InteractionQueryError(`At most ${INTERACTION_SUMMARY_MAX_KEYS} keys at once.`)
  const seen = new Set<string>()
  let terms = 0
  return raw.map((k) => {
    const key = typeof k?.key === 'string' ? k.key : ''
    if (key.length === 0 || key.length > 200) throw new InteractionQueryError('Every key is 1–200 characters.')
    if (seen.has(key)) throw new InteractionQueryError(`The key "${key}" is asked twice.`)
    seen.add(key)
    const addresses = new Set<string>()
    for (const a of k.addresses ?? []) {
      const n = normalizeInteractionAddress(a)
      if (n === null) throw new InteractionQueryError(`"${a}" is not an email address.`)
      addresses.add(n)
    }
    const domains = new Set<string>()
    for (const d of k.domains ?? []) {
      let n: string
      try {
        n = normalizeDomain(d)
      } catch (err) {
        throw new InteractionQueryError(err instanceof Error ? err.message : `"${d}" is not a domain.`)
      }
      if (isFreeMailDomain(n)) throw new InteractionQueryError(`${n} is a free-mail domain: it never identifies an organisation.`)
      domains.add(n)
    }
    if (addresses.size + domains.size === 0) throw new InteractionQueryError(`The key "${key}" names no address and no domain.`)
    terms += addresses.size + domains.size
    if (terms > INTERACTION_SUMMARY_MAX_TERMS) throw new InteractionQueryError(`At most ${INTERACTION_SUMMARY_MAX_TERMS} addresses and domains at once.`)
    return { key, addresses: [...addresses], domains: [...domains] }
  })
}

/** A read asked for something the ledger cannot answer (no address, a wrong limit). */
export class InteractionQueryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InteractionQueryError'
  }
}

export type InteractionLedger = ReturnType<typeof interactionLedger>

export function interactionLedger(deps: LedgerDeps) {
  const now = () => deps.now?.() ?? new Date()
  const isOptedOut = async (userId: string): Promise<boolean> => (await deps.store.optedOutAmong([userId])).has(userId)
  return {
    async report(
      moduleId: string,
      reports: InteractionReport | readonly InteractionReport[],
      options: InteractionReportOptions = {},
    ): Promise<InteractionReportResult> {
      const list = (Array.isArray(reports) ? reports : [reports as InteractionReport]).map(parseInteractionReport)
      const members = list.map((r) => r.memberUserId).filter((u): u is string => u !== null)
      const out = await deps.store.optedOutAmong(members)
      let stored = 0
      let skipped = 0
      for (const r of list) {
        if (r.memberUserId !== null && out.has(r.memberUserId)) {
          skipped++
          continue
        }
        const { id, inserted } = await deps.store.upsert(moduleId, r)
        stored++
        if (inserted && options.backfill !== true) {
          await deps.recorded({
            id,
            sourceModule: moduleId,
            kind: r.sourceKind,
            direction: r.direction,
            occurredAt: r.occurredAt.toISOString(),
            addresses: [...new Set(r.participants.map((p) => p.address))],
          })
        }
      }
      return { stored, skipped }
    },

    async withdraw(moduleId: string, sourceIds: string | readonly string[]): Promise<{ removed: number }> {
      const ids = typeof sourceIds === 'string' ? [sourceIds] : [...sourceIds]
      return { removed: await deps.store.withdraw(moduleId, ids) }
    },

    async list(q: InteractionQuery): Promise<InteractionPage> {
      const limit = q.limit ?? DEFAULT_LIST_LIMIT
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) throw new InteractionQueryError(`limit is 1–${MAX_LIST_LIMIT}.`)
      const kinds = q.kinds && q.kinds.length > 0 ? q.kinds : null
      for (const k of kinds ?? []) if (!(INTERACTION_KINDS as readonly string[]).includes(k)) throw new InteractionQueryError(`"${k}" is not an interaction kind.`)
      return deps.store.list({
        addresses: queryAddresses(q.addresses),
        kinds,
        since: q.since ?? null,
        until: q.until ?? null,
        limit,
        cursor: q.cursor ?? null,
      })
    },

    async summary(addresses: string[], at?: Date): Promise<InteractionSummary[]> {
      return deps.store.summarize(queryAddresses(addresses), at ?? now())
    },

    /**
     * One aggregate per key (a record's addresses and/or domains), each exchange counted once per key.
     * `excludeAddresses`: addresses that match no key — privacy mode's hidden members for a reader
     * (interactions.summary); official modules read without it and mask members themselves.
     */
    async summaryOf(keys: InteractionSummaryKey[], at?: Date, opts: { excludeAddresses?: readonly string[] } = {}): Promise<InteractionKeySummary[]> {
      return deps.store.summarizeKeys(queryKeys(keys), at ?? now(), opts.excludeAddresses ?? [])
    },

    isOptedOut,

    async participation(userId: string): Promise<{ included: boolean }> {
      return { included: !(await isOptedOut(userId)) }
    },

    /** `removed`: rows deleted because they opted out; `changed`: the choice differs from before. */
    async setParticipation(userId: string, included: boolean): Promise<{ included: boolean; changed: boolean; removed: number }> {
      const changed = await deps.store.setOptedOut(userId, !included)
      // Opting out deletes what is stored, also when they had opted out before (a report racing the switch).
      const removed = included ? 0 : await deps.store.deleteMember(userId)
      return { included, changed, removed }
    },
  }
}
