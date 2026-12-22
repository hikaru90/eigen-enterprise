import { z } from 'zod'
import { fact } from '$lib/i18n/stored-fact'
import { KernelError } from './errors'
import type { ToolContext, ToolDescriptor } from './types'

/**
 * The business ledger's audit reads (A0, plan/phase-business-ledger.md §4.1): the head of each
 * hash-chained ledger (ledger.status) and a full recompute of its chain (ledger.verify).
 * Owner or admin, as a person. The reads append nothing; ledger.witness_now appends a `witnessed`
 * event (Cloud's signed receipt) to each ledger that moved since its last witness.
 */

export const KERNEL_LEDGER_TOOL_NAMES = ['ledger.status', 'ledger.verify', 'ledger.witness_now'] as const

/** The ledgers there are (src/lib/server/ledger/types.ts LEDGER_NAMES). */
export const LEDGERS = ['archive', 'journal', 'invoices'] as const
export type Ledger = (typeof LEDGERS)[number]

export type WitnessState = 'witnessed' | 'behind' | 'unwitnessed'

export type LedgerHead = {
  ledger: Ledger
  seq: number
  hash: string
  updatedAt: string | null
  /** Cloud's last receipt, from the ledger's own newest `witnessed` event. */
  lastWitness: { seq: number; witnessedAt: string; keyId: string } | null
  /** witnessed: the receipt covers every real event; behind: events came after it; unwitnessed: none yet (or no Cloud). */
  witnessState: WitnessState
  /** The last weekly self-check that found the chain intact (a broken one is not recorded in the ledger, it raises the alarm). */
  lastVerify: { at: string; ok: boolean } | null
}

export type LedgerStatus = {
  /** cloud: witnessed nightly by eigenEnterprise Cloud; none: this server has no Cloud connection, nothing witnesses it. */
  witnessing: 'cloud' | 'none'
  ledgers: LedgerHead[]
}

export type LedgerWitnessOutcome =
  | { status: 'unwitnessed' }
  | { status: 'done'; witnessed: Array<{ ledger: Ledger; seq: number; keyId: string }>; current: Ledger[] }

export type LedgerVerifyOutcome =
  | { ledger: Ledger; ok: true; count: number; headSeq: number; headHash: string }
  | { ledger: Ledger; ok: false; count: number; firstBadSeq: number; reason: string }

export type LedgerPort = {
  /** Whether this person is the owner or an admin. */
  canAudit(userId: string): Promise<boolean>
  /** The head of each ledger (seq 0 and the genesis hash for one nothing was appended to yet) and its witnessing. */
  status(): Promise<LedgerStatus>
  verify(ledger: Ledger): Promise<LedgerVerifyOutcome>
  /** Has Cloud witness every ledger that moved since its last witness (witness-run.ts). */
  witnessNow(): Promise<LedgerWitnessOutcome>
}

const headSchema = z.object({
  ledger: z.enum(LEDGERS),
  seq: z.number().int().nonnegative(),
  hash: z.string(),
  updatedAt: z.string().nullable(),
  lastWitness: z.object({ seq: z.number(), witnessedAt: z.string(), keyId: z.string() }).nullable(),
  witnessState: z.enum(['witnessed', 'behind', 'unwitnessed']),
  lastVerify: z.object({ at: z.string(), ok: z.boolean() }).nullable(),
})

const witnessOutcomeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unwitnessed') }),
  z.object({
    status: z.literal('done'),
    witnessed: z.array(z.object({ ledger: z.enum(LEDGERS), seq: z.number(), keyId: z.string() })),
    current: z.array(z.enum(LEDGERS)),
  }),
])

const verifySchema = z.discriminatedUnion('ok', [
  z.object({ ledger: z.enum(LEDGERS), ok: z.literal(true), count: z.number(), headSeq: z.number(), headHash: z.string() }),
  z.object({ ledger: z.enum(LEDGERS), ok: z.literal(false), count: z.number(), firstBadSeq: z.number(), reason: z.string() }),
])

const verifyInput = z.object({ ledger: z.enum(LEDGERS).optional() }).strict()

async function auditor(port: LedgerPort, ctx: ToolContext): Promise<void> {
  if (ctx.principal.kind !== 'human') {
    throw new KernelError('no_person', 'This runs as a person (their own capability); this call runs as no person.')
  }
  if (!(await port.canAudit(ctx.principal.id))) throw new KernelError('permission_denied', 'Only the owner or an admin can read the ledgers.')
}

export function createLedgerTools(deps: { port: LedgerPort }): ToolDescriptor[] {
  const { port } = deps
  return [
    {
      name: 'ledger.status',
      module: 'kernel',
      summary:
        'Read the head of each business ledger (archive, journal): the last sequence number (0 = nothing appended yet), its hash, when it moved last, Cloud’s last witness of it (witnessState witnessed | behind | unwitnessed; witnessing none = this server has no Cloud connection, so nothing witnesses it) and the last weekly self-check. Owner or admin.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ witnessing: z.enum(['cloud', 'none']), ledgers: z.array(headSchema) }),
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx) => {
        await auditor(port, ctx)
        return await port.status()
      },
    },
    {
      name: 'ledger.verify',
      module: 'kernel',
      summary:
        'Check a business ledger’s hash chain end to end: numbering from 1 without gaps, every hash recomputed, the head matching the last event. Without `ledger` it checks every ledger. A broken chain is reported (ok false, firstBadSeq, reason), not thrown. Owner or admin.',
      auditClass: 'read',
      inputSchema: verifyInput,
      outputSchema: z.object({ results: z.array(verifySchema) }),
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = verifyInput.parse(input)
        await auditor(port, ctx)
        const results: LedgerVerifyOutcome[] = []
        for (const ledger of i.ledger ? [i.ledger] : LEDGERS) results.push(await port.verify(ledger))
        return { results }
      },
    },
    {
      name: 'ledger.witness_now',
      module: 'kernel',
      summary:
        'Have eigenEnterprise Cloud witness the business ledgers now (it also runs every night): each ledger that moved since its last witness gets Cloud’s signed receipt, checked against Cloud’s key and kept in the ledger as a `witnessed` event. status unwitnessed = this server has no Cloud connection. If Cloud already witnessed a different history, nothing is appended and the owner and admins are alarmed. Owner or admin.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_ledger_witness_now'),
      inputSchema: z.object({}).strict(),
      outputSchema: witnessOutcomeSchema,
      permission: { roles: ['admin'] },
      handler: async (ctx) => {
        await auditor(port, ctx)
        return await port.witnessNow()
      },
    },
  ]
}
