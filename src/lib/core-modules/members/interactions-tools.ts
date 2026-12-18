import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { InteractionLedger } from '$lib/server/interactions/ledger'
import {
  maskInteractionKeySummaries,
  maskInteractionPage,
  maskInteractionSummaries,
  visibleQueryAddresses,
  type InteractionsPrivacy,
} from '$lib/server/interactions/privacy'
import { INTERACTION_KINDS, type InteractionBackfillRun } from '$lib/server/interactions/types'
import { MEMBERS_MODULE_ID } from './manifest'

/**
 * interactions.* (plan/phase-crm.md §3.1): the core's interaction ledger — who talked to whom and
 * when, never what was said. Members owns the namespace (the ledger is about people and each member
 * decides for their own mailbox, calendar and calls); the UI is a client of these tools
 * (Settings → Account, ui-parity.ts).
 *
 * - `interactions.get_my_participation` / `set_my_participation`: a member keeps their own sources
 *   out (and what was stored of them is deleted), or lets them in again (their own backfill is queued).
 * - `interactions.list` / `interactions.summary`: every member reads who/when/channel/which member;
 *   privacy mode leaves out the members it hides from the reader ($lib/server/interactions/privacy).
 * - `interactions.backfill` / `interactions.backfill_status` (admins): every source module reports
 *   what it already holds, as a background job; idempotent.
 */

export const INTERACTIONS_TOOL_NAMES = [
  'interactions.get_my_participation',
  'interactions.set_my_participation',
  'interactions.list',
  'interactions.summary',
  'interactions.backfill',
  'interactions.backfill_status',
] as const

export type InteractionsToolDeps = {
  ledger?: () => Promise<InteractionLedger>
  /** Queues a backfill run as `requestedBy`; `memberUserId` set = only that member's own sources. */
  requestBackfill?: (requestedBy: string, memberUserId: string | null) => Promise<InteractionBackfillRun>
  backfillRuns?: (limit: number) => Promise<InteractionBackfillRun[]>
  /** Privacy mode for the reader (the members it hides from them, by id and address). */
  privacy?: (viewerId: string | null) => Promise<InteractionsPrivacy>
}

async function liveLedger(): Promise<InteractionLedger> {
  return (await import('$lib/server/interactions/live')).liveInteractions()
}

async function liveRequestBackfill(requestedBy: string, memberUserId: string | null): Promise<InteractionBackfillRun> {
  return (await import('$lib/server/interactions/live')).requestInteractionsBackfill(requestedBy, memberUserId)
}

async function livePrivacy(viewerId: string | null): Promise<InteractionsPrivacy> {
  return (await import('$lib/server/interactions/live')).interactionsPrivacyFor(viewerId)
}

async function liveBackfillRuns(limit: number): Promise<InteractionBackfillRun[]> {
  return (await import('$lib/server/interactions/live')).interactionsBackfillRuns(limit)
}

function selfOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') {
    throw new KernelError('no_person', 'Whether a mailbox and calendar are in the ledger is a person’s own choice; this call runs as no person.')
  }
  return ctx.principal.id
}

/** A read the ledger refuses (no address, a wrong limit or cursor) is the caller's input. */
async function asked<T>(run: () => Promise<T>): Promise<T> {
  const [{ InteractionQueryError }, { InteractionCursorError }] = await Promise.all([
    import('$lib/server/interactions/ledger'),
    import('$lib/server/interactions/types'),
  ])
  try {
    return await run()
  } catch (err) {
    if (err instanceof InteractionQueryError || err instanceof InteractionCursorError) throw new KernelError('invalid_input', err.message)
    throw err
  }
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

function runView(r: InteractionBackfillRun) {
  return { ...r, createdAt: r.createdAt.toISOString(), startedAt: iso(r.startedAt), finishedAt: iso(r.finishedAt) }
}

const noInput = z.object({}).strict()
const participationInput = z.object({ included: z.boolean() }).strict()
const when = z.string().datetime({ offset: true })
const listInput = z
  .object({
    addresses: z.array(z.string().min(1).max(320)).min(1).max(200),
    kinds: z.array(z.enum(INTERACTION_KINDS)).optional(),
    since: when.optional(),
    until: when.optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().min(1).optional(),
  })
  .strict()
const summaryKeyInput = z
  .object({
    key: z.string().min(1).max(200),
    addresses: z.array(z.string().min(1).max(320)).max(200).optional(),
    domains: z.array(z.string().min(1).max(320)).max(50).optional(),
  })
  .strict()
const summaryInput = z
  .object({
    addresses: z.array(z.string().min(1).max(320)).min(1).max(200).optional(),
    keys: z.array(summaryKeyInput).min(1).max(200).optional(),
  })
  .strict()
  .refine((i) => (i.addresses === undefined) !== (i.keys === undefined), { message: 'Give either "addresses" or "keys".' })
const statusInput = z.object({ limit: z.number().int().min(1).max(50).optional() }).strict()

export function createInteractionsTools(deps: InteractionsToolDeps = {}): ToolDescriptor[] {
  const ledger = deps.ledger ?? liveLedger
  const requestBackfill = deps.requestBackfill ?? liveRequestBackfill
  const backfillRuns = deps.backfillRuns ?? liveBackfillRuns
  const privacy = deps.privacy ?? livePrivacy
  return [
    {
      name: 'interactions.get_my_participation',
      module: MEMBERS_MODULE_ID,
      summary:
        'Whether your own mailbox, calendar and calls are in the company’s interaction ledger (Settings → Account): colleagues see that and when you were in touch with someone — never what was said. included false = you keep them out.',
      auditClass: 'read',
      inputSchema: noInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        noInput.parse(input ?? {})
        return { participation: await (await ledger()).participation(selfOf(ctx)) }
      },
    },
    {
      name: 'interactions.set_my_participation',
      module: MEMBERS_MODULE_ID,
      summary:
        'Keep your own mailbox, calendar and calls out of the company’s interaction ledger (included false: nothing of them is recorded from now on, and what was recorded of them is deleted), or let them in again (included true: what they already hold is filled in again in the background). Shared mailboxes are the company’s and stay in.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof participationInput>) =>
        input.included
          ? fact('activity_interactions_set_my_participation_in')
          : fact('activity_interactions_set_my_participation_out'),
      inputSchema: participationInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const { included } = participationInput.parse(input)
        const userId = selfOf(ctx)
        const out = await (await ledger()).setParticipation(userId, included)
        // In again: what their own sources hold comes back through their own backfill run.
        const backfill = included && out.changed ? await requestBackfill(userId, userId) : null
        return { participation: { included }, removed: out.removed, backfillRunId: backfill?.id ?? null }
      },
    },
    {
      name: 'interactions.list',
      module: MEMBERS_MODULE_ID,
      summary:
        'Who talked to these email addresses and when, newest first (a future meeting first): kind (mail, meeting, call, message), direction (inbound, outbound, internal, meeting), the member on our side (null = a shared mailbox), the channel (via), the source and every participant with their role. Metadata only, never subjects or text. {"addresses": [...], "kinds"?, "since"?, "until"? (ISO times), "limit"? (1–200, default 50), "cursor"? (the previous page’s next)}.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const q = listInput.parse(input)
        const p = await privacy(ctx.principal.id)
        const addresses = visibleQueryAddresses(p, q.addresses)
        if (addresses.length === 0) return { items: [], next: null }
        const stored = await asked(async () =>
          (await ledger()).list({
            addresses,
            kinds: q.kinds,
            since: q.since ? new Date(q.since) : undefined,
            until: q.until ? new Date(q.until) : undefined,
            limit: q.limit,
            cursor: q.cursor ?? null,
          }),
        )
        const page = maskInteractionPage(p, stored)
        return { items: page.items.map((i) => ({ ...i, occurredAt: i.occurredAt.toISOString() })), next: page.next }
      },
    },
    {
      name: 'interactions.summary',
      module: MEMBERS_MODULE_ID,
      summary:
        'Each email address at a glance: last interaction, next meeting, exchanges in the last 30 and 90 days, inbound / outbound / internal / meetings, and per member on our side how often and when last (who knows them best). An exchange seen by two colleagues counts once. Observations only. {"addresses": [...]} (up to 200), or one aggregate per group: {"keys": [{"key": "your name for it", "addresses"?: [...], "domains"?: ["acme.com"]}]} — a domain covers every address at it and its subdomains (not free-mail domains); an exchange reaching several of a group’s addresses counts once.',
      auditClass: 'read',
      inputSchema: summaryInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const p = await privacy(ctx.principal.id)
        const q = summaryInput.parse(input)
        if (q.keys) {
          // A hidden member's address is asked about in vain, and no domain matches it: a key left with nothing is not asked.
          const keys = q.keys
            .map((k) => ({ key: k.key, addresses: k.addresses ? visibleQueryAddresses(p, k.addresses) : [], domains: k.domains ?? [] }))
            .filter((k) => k.addresses.length + k.domains.length > 0)
          if (keys.length === 0) return { summaries: [] }
          const rows = maskInteractionKeySummaries(p, await asked(async () => (await ledger()).summaryOf(keys, undefined, { excludeAddresses: p.hiddenAddresses })))
          return {
            summaries: rows.map((s) => ({
              ...s,
              lastInteractionAt: iso(s.lastInteractionAt),
              nextMeetingAt: iso(s.nextMeetingAt),
              members: s.members.map((m) => ({ ...m, lastAt: m.lastAt.toISOString() })),
            })),
          }
        }
        const addresses = visibleQueryAddresses(p, q.addresses!)
        if (addresses.length === 0) return { summaries: [] }
        const rows = maskInteractionSummaries(p, await asked(async () => (await ledger()).summary(addresses)))
        return {
          summaries: rows.map((s) => ({
            ...s,
            lastInteractionAt: iso(s.lastInteractionAt),
            nextMeetingAt: iso(s.nextMeetingAt),
            members: s.members.map((m) => ({ ...m, lastAt: m.lastAt.toISOString() })),
          })),
        }
      },
    },
    {
      name: 'interactions.backfill',
      module: MEMBERS_MODULE_ID,
      summary:
        'Fill the interaction ledger from what is already stored: every mailbox’s mail (and every other module that reports interactions) is reported once, in the background. Safe to repeat: what is there is updated, not doubled; members who keep their mailbox out stay out. Returns the run; interactions.backfill_status shows how it went.',
      auditClass: 'mutate',
      inputSchema: noInput,
      activity: () => fact('activity_interactions_backfill'),
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        noInput.parse(input ?? {})
        return { run: runView(await requestBackfill(ctx.principal.id, null)) }
      },
    },
    {
      name: 'interactions.backfill_status',
      module: MEMBERS_MODULE_ID,
      summary:
        'The interaction ledger’s backfill runs, newest first: whose (null = the whole company, else the member who let their mailbox in again), pending / running / done / failed, how many reports each module sent, and why one failed. Counts only. {"limit"?} (default 5).',
      auditClass: 'read',
      inputSchema: statusInput,
      permission: { roles: ['admin'] },
      handler: async (_ctx, input) => {
        const { limit } = statusInput.parse(input ?? {})
        return { runs: (await backfillRuns(limit ?? 5)).map(runView) }
      },
    },
  ]
}
