import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { DomainsConfig } from '$lib/server/domains/config'

/**
 * Witnessing (business ledger §4.1): once a night the box sends the head of a hash-chained ledger
 * to Cloud; Cloud countersigns it with its Ed25519 key and keeps it. A root user on the box can then
 * no longer rewrite history silently — the receipt no longer matches the chain.
 */

export type LedgerHead = { ledger: string; seq: number; hash: string }

const statementSchema = z.object({
  v: z.literal(1),
  box: z.string().min(1),
  ledger: z.string().regex(/^[a-z_]{1,32}$/),
  seq: z.number().int().positive(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  witnessedAt: z.string().min(1),
})
export type WitnessStatement = z.infer<typeof statementSchema>

const receiptSchema = z.object({ statement: statementSchema, signature: z.string().min(1), keyId: z.string().min(1) })
export type WitnessReceipt = z.infer<typeof receiptSchema>

/** Cloud refused the head: a lower seq than already witnessed, or the same seq with another hash — the tampering signal. */
export class LedgerWitnessConflictError extends Error {
  readonly code = 'ledger_witness_conflict' as const
  constructor(message: string) {
    super(message)
    this.name = 'LedgerWitnessConflictError'
  }
}

/** Canonical JSON, identical to Cloud's: object keys sorted, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

export async function requestWitness(
  deps: { config: DomainsConfig | null; fetch: typeof fetch },
  head: LedgerHead,
): Promise<WitnessReceipt> {
  if (!deps.config) throw new KernelError('not_configured', 'This server is not connected to eigenEnterprise Cloud, so its business ledger can’t be witnessed.')
  const res = await deps.fetch(`${deps.config.apiBase}/api/ledger/v1/witness`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${deps.config.token}` },
    body: JSON.stringify({ ledger: head.ledger, seq: head.seq, hash: head.hash }),
    signal: AbortSignal.timeout(15_000),
  })
  const body: unknown = await res.json().catch(() => null)
  if (res.status === 409) {
    throw new LedgerWitnessConflictError(`Cloud refused to witness ${head.ledger} at seq ${head.seq}: it already witnessed a different history for this ledger (409)`)
  }
  if (!res.ok) throw new Error(`Cloud refused to witness the ledger head (${res.status})`)
  const parsed = receiptSchema.safeParse(body)
  if (!parsed.success) throw new Error('Cloud answered the witness request without a valid receipt')
  return parsed.data
}

/** Cloud's public key as base64 raw 32 bytes, base64 SPKI DER, or a KeyObject. */
function toKey(publicKey: string | KeyObject): KeyObject {
  if (typeof publicKey !== 'string') return publicKey
  const der = Buffer.from(publicKey, 'base64')
  if (der.length === 32) {
    // raw Ed25519 key → SPKI DER (fixed 12-byte prefix)
    return createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), der]), format: 'der', type: 'spki' })
  }
  return createPublicKey({ key: der, format: 'der', type: 'spki' })
}

export function verifyWitnessReceipt(receipt: WitnessReceipt, publicKey: string | KeyObject): boolean {
  try {
    const bytes = Buffer.from(canonicalJson(receipt.statement), 'utf8')
    return verify(null, bytes, toKey(publicKey), Buffer.from(receipt.signature, 'base64'))
  } catch {
    return false
  }
}
