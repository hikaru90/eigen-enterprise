import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { KernelError } from './errors'

/**
 * The company import (plan/phase-export.md X4, wish 29a13de3): bring a company export into a fresh
 * install. Admins only. Settings → Export → Import is a client of these tools; the CLI and the agent
 * get the same:
 *
 * 1. kernel.import_company_start: the archive (base64 here; the Settings page streams it to
 *    POST /api/imports) → its manifest is read, the format and the empty install checked, and the
 *    exported people listed with a suggested member each (same email).
 * 2. kernel.import_company_assign: the admin assigns every exported person to a member (several
 *    people may become one member; members are invited first the normal way).
 * 3. kernel.import_company_run: refuses until everyone is assigned; then the import runs in the job queue.
 * 4. kernel.import_company_status: progress and the final report.
 */

export const KERNEL_IMPORT_TOOL_NAMES = [
  'kernel.import_company_start',
  'kernel.import_company_assign',
  'kernel.import_company_run',
  'kernel.import_company_status',
] as const

/** Largest archive the tool takes inline (base64); bigger ones go through the Settings upload. */
export const MAX_IMPORT_BASE64 = 64 * 1024 * 1024

export type ImportPersonView = {
  id: string
  name: string
  email: string
  role: string
  /** The member this person becomes here (the admin's choice), or null. */
  memberId: string | null
  /** A member with the same email, offered for the admin to confirm (never assigned on its own). */
  suggestedMemberId: string | null
}

export type ImportMemberView = { id: string; name: string; email: string; role: string }

export type CompanyImportView = {
  id: string
  status: 'uploaded' | 'queued' | 'running' | 'done' | 'failed' | 'deleted'
  requestedBy: string
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  bytes: number | null
  source: { format: number; company: string | null; exportedAt: string; appVersion: string; embeddingModel: string | null }
  people: ImportPersonView[]
  members: ImportMemberView[]
  /** Everyone is assigned to a member here: kernel.import_company_run may start. */
  ready: boolean
  progress: { phase: 'tables' | 'files' | 'finishing' | 'graph'; table: string | null; tablesDone: number; tablesTotal: number; rows: number } | null
  report: {
    tables: { table: string; rows: number; skipped: number; duplicates: number; unlinked: number }[]
    vectors: { reused: number; reembed: number; tables: { table: string; action: 'reuse' | 'reembed'; reason: string }[] }
    reembedding: Record<string, { queued: number; done: number }>
    graph: { contents: number; entities: number }
    files: number
    keptOwn: { table: string; rows: number }[]
    reconnect: { table: string; rows: number; reason: string }[]
    skipped: { table: string; rows: number; reason: string }[]
  } | null
  error: string | null
}

export type ImportPort = {
  isAdmin(userId: string): Promise<boolean>
  /** Stores the archive, reads its manifest and people, checks format and an empty install. */
  start(userId: string, archive: AsyncIterable<Uint8Array>): Promise<CompanyImportView>
  /** Sets (or with null clears) people's members; returns the import. */
  assign(id: string, assignments: Record<string, string | null>): Promise<CompanyImportView | null>
  /** Queues the import; refuses while anyone is unassigned or the install holds company content. */
  run(id: string, userId: string): Promise<CompanyImportView | null>
  get(id: string): Promise<CompanyImportView | null>
  /** The newest import, if any (Settings shows it). */
  latest(): Promise<CompanyImportView | null>
}

const personSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.string(),
  memberId: z.string().nullable(),
  suggestedMemberId: z.string().nullable(),
})
const countSchema = z.object({ table: z.string(), rows: z.number() })
const viewSchema = z.object({
  id: z.string(),
  status: z.enum(['uploaded', 'queued', 'running', 'done', 'failed', 'deleted']),
  requestedBy: z.string(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  bytes: z.number().nullable(),
  source: z.object({ format: z.number(), company: z.string().nullable(), exportedAt: z.string(), appVersion: z.string(), embeddingModel: z.string().nullable() }),
  people: z.array(personSchema),
  members: z.array(z.object({ id: z.string(), name: z.string(), email: z.string(), role: z.string() })),
  ready: z.boolean(),
  progress: z
    .object({ phase: z.enum(['tables', 'files', 'finishing', 'graph']), table: z.string().nullable(), tablesDone: z.number(), tablesTotal: z.number(), rows: z.number() })
    .nullable(),
  report: z
    .object({
      tables: z.array(z.object({ table: z.string(), rows: z.number(), skipped: z.number(), duplicates: z.number(), unlinked: z.number() })),
      vectors: z.object({
        reused: z.number(),
        reembed: z.number(),
        tables: z.array(z.object({ table: z.string(), action: z.enum(['reuse', 'reembed']), reason: z.string() })),
      }),
      reembedding: z.record(z.string(), z.object({ queued: z.number(), done: z.number() })),
      graph: z.object({ contents: z.number(), entities: z.number() }),
      files: z.number(),
      keptOwn: z.array(countSchema),
      reconnect: z.array(countSchema.extend({ reason: z.string() })),
      skipped: z.array(countSchema.extend({ reason: z.string() })),
    })
    .nullable(),
  error: z.string().nullable(),
})

const startInput = z
  .object({ archive_base64: z.string().min(1).max(MAX_IMPORT_BASE64).describe('The company export zip (kernel.export_company’s download), base64.') })
  .strict()
const assignInput = z
  .object({
    id: z.string().uuid(),
    assignments: z
      .record(z.string(), z.string().nullable())
      .describe('Exported person id → member id here (null clears). Several people may get the same member.'),
  })
  .strict()
const idInput = z.object({ id: z.string().uuid() }).strict()

async function admin(port: ImportPort, ctx: ToolContext): Promise<string> {
  if (ctx.principal.kind !== 'human') {
    throw new KernelError('no_person', 'This runs as a person (an admin); this call runs as no person.')
  }
  if (!(await port.isAdmin(ctx.principal.id))) throw new KernelError('permission_denied', 'Only the owner or an admin can import a company.')
  return ctx.principal.id
}

async function found(p: Promise<CompanyImportView | null>, id: string): Promise<CompanyImportView> {
  const v = await p
  if (!v) throw new KernelError('invalid_input', `No company import ${id}.`)
  return v
}

export function createImportTools(deps: { port: ImportPort }): ToolDescriptor[] {
  const { port } = deps
  return [
    {
      name: 'kernel.import_company_start',
      module: 'kernel',
      summary:
        'Start importing a company export (kernel.export_company’s zip) into this fresh install (Settings → Export → Import). Reads the archive’s manifest, refuses an unknown export format or an install that already holds company content (naming those tables), and returns the exported people with a suggested member each (same email). Nothing is written yet: assign every person with kernel.import_company_assign, then kernel.import_company_run. Admins; waits for a person’s approval.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      approvalAlways: true,
      activity: () => fact('activity_kernel_import_company_start'),
      inputSchema: startInput,
      outputSchema: viewSchema,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const { archive_base64 } = startInput.parse(input)
        const userId = await admin(port, ctx)
        const bytes = Buffer.from(archive_base64, 'base64')
        if (!bytes.byteLength) throw new KernelError('invalid_input', 'archive_base64 holds no bytes.')
        return port.start(userId, (async function* () {
          yield new Uint8Array(bytes)
        })())
      },
    },
    {
      name: 'kernel.import_company_assign',
      module: 'kernel',
      summary:
        'Assign exported people of a company import to members of this workspace (person id → member id; null clears). Every exported person needs a member before the import runs; several people may become one member; invite missing members first (members.invite). Admins; waits for a person’s approval.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      approvalAlways: true,
      activity: () => fact('activity_kernel_import_company_assign'),
      inputSchema: assignInput,
      outputSchema: viewSchema,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const { id, assignments } = assignInput.parse(input)
        await admin(port, ctx)
        return found(port.assign(id, assignments), id)
      },
    },
    {
      name: 'kernel.import_company_run',
      module: 'kernel',
      summary:
        'Run a company import in the background: every exported table in key order with people’s ids rewritten to their members, sealed texts sealed again with this install’s key, the company brain’s vectors reused when this install embeds with the same model, files back into the blob store. Refuses until every exported person is assigned and while the install holds company content. kernel.import_company_status shows progress and the report. Admins; waits for a person’s approval.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      approvalAlways: true,
      activity: () => fact('activity_kernel_import_company_run'),
      inputSchema: idInput,
      outputSchema: viewSchema,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const { id } = idInput.parse(input)
        const userId = await admin(port, ctx)
        return found(port.run(id, userId), id)
      },
    },
    {
      name: 'kernel.import_company_status',
      module: 'kernel',
      summary:
        'A company import: its people and their members, progress while it runs, and the report when done (rows per table, vectors reused vs re-embedded, `reembedding` per table: rows another model embedded that this install embeds again, queued vs done as the background jobs go, `graph`: contents and entities of the company graph rebuilt from the imported rows, what this install kept as its own, what to connect again, what was skipped and why). Without id: the newest import. Admins.',
      auditClass: 'read',
      inputSchema: z.object({ id: z.string().uuid().optional() }).strict(),
      outputSchema: z.object({ import: viewSchema.nullable() }),
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const { id } = z.object({ id: z.string().uuid().optional() }).strict().parse(input)
        await admin(port, ctx)
        return { import: id ? await found(port.get(id), id) : await port.latest() }
      },
    },
  ]
}
