import { z } from 'zod'
import { KernelError } from './errors'
import type { ToolContext, ToolDescriptor } from './types'

/**
 * The business ledger's audit reads (A0, plan/phase-business-ledger.md §4.1): the head of each
 * hash-chained ledger (ledger.status) and a full recompute of its chain (ledger.verify).
 * Owner or admin, as a person; read-only. Nothing here appends or changes an event.
 */

export const KERNEL_LEDGER_TOOL_NAMES = ['ledger.status', 'ledger.verify'] as const

/** The ledgers there are (src/lib/server/ledger/types.ts LEDGER_NAMES). */
export const LEDGERS = ['archive', 'journal'] as const
export type Ledger = (typeof LEDGERS)[number]

export type LedgerHead = { ledger: Ledger; seq: number; hash: string; updatedAt: string | null }

export type LedgerVerifyOutcome =
  | { ledger: Ledger; ok: true; count: number; headSeq: number; headHash: string }
  | { ledger: Ledger; ok: false; count: number; firstBadSeq: number; reason: string }

export type LedgerPort = {
  /** Whether this person is the owner or an admin. */
  canAudit(userId: string): Promise<boolean>
  /** The head of each ledger (seq 0 and the genesis hash for one nothing was appended to yet). */
  heads(): Promise<LedgerHead[]>
  verify(ledger: Ledger): Promise<LedgerVerifyOutcome>
}

const headSchema = z.object({
  ledger: z.enum(LEDGERS),
  seq: z.number().int().nonnegative(),
  hash: z.string(),
  updatedAt: z.string().nullable(),
})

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
        'Read the head of each business ledger (archive, journal): the last sequence number (0 = nothing appended yet), its hash and when it moved last. Owner or admin.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ ledgers: z.array(headSchema) }),
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx) => {
        await auditor(port, ctx)
        return { ledgers: await port.heads() }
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
  ]
}
