import { z } from 'zod'
import type { DomainsConfig } from '$lib/server/domains/config'
import type { AppendInput } from './append'
import type { ActorSnapshot, LedgerName } from './types'
import type { VerifyResult } from './verify'
import { LedgerWitnessConflictError, requestWitness, verifyWitnessReceipt, type WitnessReceipt } from './witness'

/**
 * The ledger's nightly witnessing and weekly self-check (plan/phase-business-ledger.md §4.1).
 * Witnessing: the head of every ledger with events goes to Cloud, Cloud's signed receipt is
 * checked against Cloud's public key and kept in the ledger itself (a `witnessed` event).
 * Verify: every chain is recomputed; an intact one gets a `verified` event, a broken one gets
 * nothing on top and raises the alarm instead. A box without Cloud (self-hosted) is not witnessed
 * at all — `ledger.status` says `unwitnessed`; there is no RFC 3161 timestamping yet.
 */

/** Bookkeeping events: they do not move what a witness vouches for. */
export const WITNESSED_KIND = 'witnessed'
export const VERIFIED_KIND = 'verified'
export const BOOKKEEPING_KINDS = [WITNESSED_KIND, VERIFIED_KIND] as const

export const SYSTEM_ACTOR: ActorSnapshot = { id: 'system', kind: 'system', name: 'eigenEnterprise' }

export type LedgerHeadRow = { ledger: LedgerName; seq: number; hash: string }
export type StoredEvent = { seq: number; at: string; payload: unknown }

/** Why the business ledger raised its alarm: a broken chain, or Cloud holds another history. */
export type LedgerAlarm = { ledger: LedgerName; seq: number; reason: 'chain' | 'witness'; detail: string }

export type WitnessRunDeps = {
  /** Cloud's address and this box's token; null on a box without Cloud. */
  config: DomainsConfig | null
  fetch: typeof fetch
  /** Head rows with at least one event (seq > 0). */
  heads(): Promise<LedgerHeadRow[]>
  /** The newest event of one of `kinds` (or of any kind but them, with `not`). */
  lastOf(ledger: LedgerName, kinds: readonly string[], not?: boolean): Promise<StoredEvent | null>
  append(input: AppendInput): Promise<void>
  verify(ledger: LedgerName): Promise<VerifyResult>
  alarm(a: LedgerAlarm): Promise<void>
}

export type WitnessRunResult =
  | { status: 'unwitnessed' }
  | { status: 'done'; witnessed: Array<{ ledger: LedgerName; seq: number; keyId: string }>; current: LedgerName[] }

const keySchema = z.object({ keyId: z.string().min(1), publicKey: z.string().min(1) })
/** Cloud's public keys by keyId, for this process (a key never changes under its id). */
const publicKeys = new Map<string, string>()

/** For specs: forget the cached keys. */
export function clearWitnessKeyCache(): void {
  publicKeys.clear()
}

async function publicKeyFor(d: Pick<WitnessRunDeps, 'config' | 'fetch'>, keyId: string): Promise<string> {
  const cached = publicKeys.get(keyId)
  if (cached) return cached
  const res = await d.fetch(`${d.config!.apiBase}/api/ledger/v1/witness/public-key`, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`Cloud’s witness key could not be read (${res.status})`)
  const parsed = keySchema.safeParse(await res.json().catch(() => null))
  if (!parsed.success) throw new Error('Cloud answered without a valid witness key')
  publicKeys.set(parsed.data.keyId, parsed.data.publicKey)
  if (parsed.data.keyId !== keyId) throw new Error(`Cloud signed with key ${keyId} but publishes key ${parsed.data.keyId}`)
  return parsed.data.publicKey
}

const witnessPayload = z.object({ statement: z.object({ seq: z.number(), witnessedAt: z.string() }).passthrough(), keyId: z.string() }).passthrough()

/** The last witness of a ledger, read from its own `witnessed` event. */
export function readWitness(e: StoredEvent | null): { seq: number; witnessedAt: string; keyId: string } | null {
  if (!e) return null
  const p = witnessPayload.parse(e.payload)
  return { seq: p.statement.seq, witnessedAt: p.statement.witnessedAt, keyId: p.keyId }
}

/** witnessed: the last witness covers every real event; behind: events came after it; unwitnessed: never witnessed. */
export function witnessState(lastWitnessSeq: number | null, lastRealSeq: number | null): 'witnessed' | 'behind' | 'unwitnessed' {
  if (lastWitnessSeq === null) return 'unwitnessed'
  return lastRealSeq === null || lastWitnessSeq >= lastRealSeq ? 'witnessed' : 'behind'
}

export async function witnessLedgers(d: WitnessRunDeps): Promise<WitnessRunResult> {
  if (!d.config) return { status: 'unwitnessed' }
  const witnessed: Array<{ ledger: LedgerName; seq: number; keyId: string }> = []
  const current: LedgerName[] = []
  for (const head of await d.heads()) {
    if (head.seq <= 0) continue
    const last = readWitness(await d.lastOf(head.ledger, [WITNESSED_KIND]))
    const real = await d.lastOf(head.ledger, BOOKKEEPING_KINDS, true)
    if (witnessState(last?.seq ?? null, real?.seq ?? null) === 'witnessed') {
      current.push(head.ledger)
      continue
    }
    let receipt: WitnessReceipt
    try {
      receipt = await requestWitness(d, head)
    } catch (err) {
      if (err instanceof LedgerWitnessConflictError) {
        await d.alarm({ ledger: head.ledger, seq: head.seq, reason: 'witness', detail: err.message })
      }
      throw err
    }
    if (receipt.statement.ledger !== head.ledger || receipt.statement.seq !== head.seq || receipt.statement.hash !== head.hash) {
      throw new Error(`Cloud’s receipt for ${head.ledger} does not name the head that was sent (seq ${head.seq})`)
    }
    if (!verifyWitnessReceipt(receipt, await publicKeyFor(d, receipt.keyId))) {
      throw new Error(`Cloud’s receipt for ${head.ledger} at seq ${head.seq} does not carry a valid signature (key ${receipt.keyId})`)
    }
    await d.append({
      ledger: head.ledger,
      actor: SYSTEM_ACTOR,
      kind: WITNESSED_KIND,
      subjectId: null,
      payload: { statement: receipt.statement, signature: receipt.signature, keyId: receipt.keyId },
    })
    witnessed.push({ ledger: head.ledger, seq: head.seq, keyId: receipt.keyId })
  }
  return { status: 'done', witnessed, current }
}

export type VerifyAllResult = Array<{ ledger: LedgerName } & VerifyResult>

/** Recomputes every ledger with events: intact → a `verified` event, broken → the alarm and nothing appended. */
export async function verifyAllLedgers(d: Pick<WitnessRunDeps, 'heads' | 'verify' | 'append' | 'alarm'>): Promise<VerifyAllResult> {
  const out: VerifyAllResult = []
  for (const head of await d.heads()) {
    if (head.seq <= 0) continue
    const r = await d.verify(head.ledger)
    out.push({ ledger: head.ledger, ...r })
    if (r.ok) {
      await d.append({ ledger: head.ledger, actor: SYSTEM_ACTOR, kind: VERIFIED_KIND, subjectId: null, payload: { ok: true, count: r.count, headSeq: r.headSeq } })
    } else {
      await d.alarm({ ledger: head.ledger, seq: r.firstBadSeq, reason: 'chain', detail: r.reason })
    }
  }
  return out
}

/** When the night's runs are due (server time): witness once a day at a slot between 02:00 and 04:00, verify Sunday night from 03:00. */
export function witnessDue(now: Date, slotMinute: number, lastDay: string | null): boolean {
  const day = now.toDateString()
  const minutes = now.getHours() * 60 + now.getMinutes()
  return lastDay !== day && minutes >= 120 + slotMinute && minutes < 240
}

export function verifyDue(now: Date, lastVerifiedAt: string | null): boolean {
  if (now.getDay() !== 0 || now.getHours() < 3) return false
  return lastVerifiedAt === null || now.getTime() - Date.parse(lastVerifiedAt) > 6 * 24 * 60 * 60_000
}

const receiptsSchema = z.object({ receipts: z.array(z.object({ statement: z.object({ seq: z.number(), hash: z.string() }).passthrough() }).passthrough()) })

/** Cloud's receipts for one ledger (newest first). */
export async function fetchReceipts(d: Pick<WitnessRunDeps, 'config' | 'fetch'>, ledger: LedgerName): Promise<Array<{ seq: number; hash: string }>> {
  const res = await d.fetch(`${d.config!.apiBase}/api/ledger/v1/witness?ledger=${encodeURIComponent(ledger)}`, {
    headers: { authorization: `Bearer ${d.config!.token}` },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`Cloud’s witness receipts could not be read (${res.status})`)
  const parsed = receiptsSchema.safeParse(await res.json().catch(() => null))
  if (!parsed.success) throw new Error('Cloud answered without a valid receipt list')
  return parsed.data.receipts.map((r) => ({ seq: r.statement.seq, hash: r.statement.hash }))
}

/**
 * What is wrong with the ledgers right now, recomputed (the security check `ledger_intact`):
 * a broken chain, or an event whose hash is not the one Cloud witnessed for its seq.
 * null when no ledger has an event yet (the check does not apply).
 */
export async function ledgerFindings(
  d: Pick<WitnessRunDeps, 'config' | 'fetch' | 'heads' | 'verify'> & { hashAt(ledger: LedgerName, seq: number): Promise<string | null> },
): Promise<LedgerAlarm[] | null> {
  const heads = (await d.heads()).filter((h) => h.seq > 0)
  if (heads.length === 0) return null
  const found: LedgerAlarm[] = []
  for (const head of heads) {
    const r = await d.verify(head.ledger)
    if (!r.ok) found.push({ ledger: head.ledger, seq: r.firstBadSeq, reason: 'chain', detail: r.reason })
    if (!d.config) continue
    for (const w of await fetchReceipts(d, head.ledger)) {
      if ((await d.hashAt(head.ledger, w.seq)) !== w.hash) {
        found.push({ ledger: head.ledger, seq: w.seq, reason: 'witness', detail: `the event at seq ${w.seq} is not the one Cloud witnessed` })
        break
      }
    }
  }
  return found
}
