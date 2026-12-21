import { z } from 'zod'
import { fact } from '$lib/i18n/stored-fact'
// Pure modules (zod + constants, no database): registering the tools touches no server service.
import {
  ArchiveError,
  ARCHIVED_CLASSES,
  archiveMetadataSchema,
  archiveSourceSchema,
  classEvidenceSchema,
  DOC_TYPES,
  DOCUMENT_STATUSES,
  HOLD_REASONS,
  RENDITION_KINDS,
  type ActorSnapshot,
  type ArchiveErrorCode,
  type ArchivedClass,
  type ArchiveMetadata,
  type ArchiveSource,
  type ClassEvidence,
  type DocType,
  type DocumentStatus,
  type HoldReason,
  type RenditionKind,
} from '$lib/server/archive/types'
import { FINANCIAL_INSTITUTION_VOUCHER_YEARS, RETENTION_LAW } from '$lib/server/archive/retention'
import { KernelError, type KernelErrorCode } from './errors'
import type { ToolContext, ToolDescriptor } from './types'

/**
 * The GoBD archive as registry tools (A1, plan/phase-business-ledger.md): what is kept, why, how long,
 * and its full history, for the UI, the `ee` CLI and the agent alike. Nothing here deletes: a wrong
 * document is voided (it stays, marked), a change is a new metadata version, every mutation is an
 * `archive` ledger event (src/lib/server/archive/service.ts).
 *
 * Who sees what: the owner and admins see and manage everything; any other member sees only the
 * documents they archived themselves and may archive, read and download (list/get/history/file/put).
 * Only archiving new bytes (put, add_rendition) is part of the Professional plan; reading, verifying,
 * holds and releases never stop with the plan (the law does not stop either).
 */

export const KERNEL_ARCHIVE_TOOL_NAMES = [
  'archive.list',
  'archive.get',
  'archive.history',
  'archive.file',
  'archive.counts',
  'archive.holds',
  'archive.settings',
  'archive.law',
  'archive.verify',
  'archive.put',
  'archive.amend',
  'archive.void',
  'archive.link',
  'archive.add_rendition',
  'archive.hold',
  'archive.release',
  'archive.set_settings',
] as const

/** archive.file returns the bytes inline up to this size; larger ones are downloaded from the page. */
export const ARCHIVE_FILE_INLINE_MAX = 25 * 1024 * 1024

// ── Shapes (service.ts's, as the port returns them) ──────────────────────────

export type ArchiveDocumentView = {
  id: string
  number: string
  originalSha256: string
  filename: string
  mime: string
  size: number
  source: ArchiveSource
  retentionClass: ArchivedClass
  receivedAt: string
  documentDate: string | null
  retainUntil: string
  status: DocumentStatus
  voidReason: string | null
  currentVersion: number
  createdAt: string
  createdBy: ActorSnapshot
}
export type ArchiveListItemView = ArchiveDocumentView & { docType: DocType; counterpartyName: string | null }
export type ArchiveHoldView = {
  id: string
  fiscalYear: number | null
  documentIds: string[] | null
  reason: HoldReason
  note: string | null
  createdAt: string
  createdBy: ActorSnapshot
  releasedAt: string | null
  releasedBy: ActorSnapshot | null
  releaseReason: string | null
}
export type ArchiveDetailView = {
  document: ArchiveDocumentView
  metadata: ArchiveMetadata
  renditions: { id: string; kind: RenditionKind; sha256: string; mime: string; filename: string; createdAt: string; actor: ActorSnapshot }[]
  links: { id: string; toRef: string; relation: string; at: string; actor: ActorSnapshot }[]
  holds: ArchiveHoldView[]
}
export type ArchiveHistoryView = {
  versions: { version: number; at: string; actor: ActorSnapshot; reason: string; retentionClass: ArchivedClass; metadata: ArchiveMetadata; evidence: ClassEvidence | null }[]
  events: { seq: number; at: string; actor: ActorSnapshot; kind: string; payload: unknown; hash: string }[]
}
export type ArchiveLedgerCheck =
  | { ok: true; count: number; headSeq: number; headHash: string }
  | { ok: false; count: number; firstBadSeq: number; reason: string }
export type ArchiveBlobCheck = { ok: boolean; checked: number; bad: { sha256: string; reason: string }[] }

export type ArchivePort = {
  /** The person's display name and whether they are the owner or an admin; null = no such member. */
  member(userId: string): Promise<{ name: string; admin: boolean } | null>
  /** The plan gate (src/lib/server/plan/gate.ts assertLedger): throws plan_limit when the plan lacks the ledger. */
  assertLedger(): Promise<void>
  list(input: {
    year?: number
    docType?: DocType
    retentionClass?: ArchivedClass
    status?: DocumentStatus
    q?: string
    createdBy?: string
    limit: number
    cursor?: string | null
  }): Promise<{ items: ArchiveListItemView[]; nextCursor: string | null }>
  get(id: string): Promise<ArchiveDetailView>
  history(id: string): Promise<ArchiveHistoryView>
  readFile(id: string, renditionId?: string): Promise<{ bytes: Uint8Array; mime: string; filename: string }>
  counts(): Promise<{ year: number; retentionClass: ArchivedClass; status: DocumentStatus; count: number }[]>
  holds(input: { active?: boolean }): Promise<ArchiveHoldView[]>
  settings(): Promise<{ financialInstitution: boolean; updatedAt: string }>
  put(
    actor: ActorSnapshot,
    input: {
      bytes: Uint8Array
      filename: string
      mime: string
      source: ArchiveSource
      retentionClass: ArchivedClass
      evidence: ClassEvidence
      metadata: ArchiveMetadata
      receivedAt?: Date
    },
  ): Promise<{ documentId: string; number: string; retainUntil: string; existing: boolean }>
  amend(actor: ActorSnapshot, id: string, input: { metadata?: ArchiveMetadata; retentionClass?: ArchivedClass; reason: string }): Promise<{ version: number; retainUntil: string }>
  void(actor: ActorSnapshot, id: string, reason: string): Promise<void>
  link(actor: ActorSnapshot, id: string, toRef: string, relation: string): Promise<{ linkId: string }>
  addRendition(actor: ActorSnapshot, id: string, input: { bytes: Uint8Array; kind: RenditionKind; mime: string; filename: string }): Promise<{ renditionId: string; sha256: string }>
  hold(actor: ActorSnapshot, scope: { fiscalYear: number } | { documentIds: string[] }, reason: HoldReason, note: string | null): Promise<{ holdId: string }>
  release(actor: ActorSnapshot, holdId: string, reason: string): Promise<void>
  setSettings(actor: ActorSnapshot, input: { financialInstitution: boolean }): Promise<{ financialInstitution: boolean; extended: number }>
  verify(): Promise<{ ledger: ArchiveLedgerCheck; blobs: ArchiveBlobCheck }>
}

// ── Schemas ──────────────────────────────────────────────────────────────────

const actorSchema = z.object({ id: z.string(), kind: z.string(), name: z.string() })
const documentSchema = z.object({
  id: z.string(),
  number: z.string(),
  originalSha256: z.string(),
  filename: z.string(),
  mime: z.string(),
  size: z.number(),
  source: archiveSourceSchema,
  retentionClass: z.enum(ARCHIVED_CLASSES),
  receivedAt: z.string(),
  documentDate: z.string().nullable(),
  retainUntil: z.string(),
  status: z.enum(DOCUMENT_STATUSES),
  voidReason: z.string().nullable(),
  currentVersion: z.number(),
  createdAt: z.string(),
  createdBy: actorSchema,
})
const holdSchema = z.object({
  id: z.string(),
  fiscalYear: z.number().nullable(),
  documentIds: z.array(z.string()).nullable(),
  reason: z.enum(HOLD_REASONS),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: actorSchema,
  releasedAt: z.string().nullable(),
  releasedBy: actorSchema.nullable(),
  releaseReason: z.string().nullable(),
})
const detailSchema = z.object({
  document: documentSchema,
  metadata: archiveMetadataSchema,
  renditions: z.array(z.object({ id: z.string(), kind: z.enum(RENDITION_KINDS), sha256: z.string(), mime: z.string(), filename: z.string(), createdAt: z.string(), actor: actorSchema })),
  links: z.array(z.object({ id: z.string(), toRef: z.string(), relation: z.string(), at: z.string(), actor: actorSchema })),
  holds: z.array(holdSchema),
})
const historySchema = z.object({
  versions: z.array(
    z.object({
      version: z.number(),
      at: z.string(),
      actor: actorSchema,
      reason: z.string(),
      retentionClass: z.enum(ARCHIVED_CLASSES),
      metadata: archiveMetadataSchema,
      evidence: classEvidenceSchema.nullable(),
    }),
  ),
  events: z.array(z.object({ seq: z.number(), at: z.string(), actor: actorSchema, kind: z.string(), payload: z.unknown().describe('The event as the archive ledger recorded it (its shape depends on kind).'), hash: z.string() })),
})
const settingsSchema = z.object({ financialInstitution: z.boolean(), updatedAt: z.string() })

const base64 = z.string().min(1).describe('The file’s bytes, base64.')
const id = z.string().uuid()

const listInput = z
  .object({
    year: z.number().int().min(1900).max(9999).optional().describe('The fiscal year (the year the retention period starts after).'),
    docType: z.enum(DOC_TYPES).optional(),
    retentionClass: z.enum(ARCHIVED_CLASSES).optional(),
    status: z.enum(DOCUMENT_STATUSES).optional(),
    q: z.string().max(200).optional().describe('Text in the filename, the archive number or the counterparty’s name.'),
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().optional().describe('nextCursor of the previous page.'),
  })
  .strict()
const idInput = z.object({ id }).strict()
const fileInput = z.object({ id, renditionId: z.string().uuid().optional().describe('A rendition instead of the original.') }).strict()
const holdsInput = z.object({ active: z.boolean().optional().describe('true: only holds still in force; false: only released ones.') }).strict()
const putInput = z
  .object({
    filename: z.string().min(1).max(255),
    mime: z.string().min(1).max(200),
    base64,
    retentionClass: z.enum(ARCHIVED_CLASSES).describe('voucher 8 years (10 for financial institutions), business_letter 6, books 10, tax_other 6 (archive.law).'),
    metadata: archiveMetadataSchema.describe('docType is required; documentDate (YYYY-MM-DD) starts the retention period with the receipt year, whichever is later.'),
    receivedAt: z.string().datetime({ offset: true }).optional().describe('When the document was received (ISO); default now.'),
  })
  .strict()
const amendInput = z
  .object({
    id,
    metadata: archiveMetadataSchema.optional().describe('The full new metadata (a new version; the old one stays).'),
    retentionClass: z.enum(ARCHIVED_CLASSES).optional(),
    reason: z.string().min(1).max(2000),
  })
  .strict()
const voidInput = z.object({ id, reason: z.string().min(1).max(2000) }).strict()
const linkInput = z
  .object({
    id,
    toRef: z.string().min(1).max(500).describe('archive:<uuid>, mail:<id>, drive:<id> or acc:booking:<id>.'),
    relation: z.string().min(1).max(100).describe('How they relate, e.g. attachment_of, corrects, paid_by.'),
  })
  .strict()
const renditionInput = z
  .object({ id, kind: z.enum(RENDITION_KINDS), mime: z.string().min(1).max(200), filename: z.string().min(1).max(255), base64 })
  .strict()
const holdInput = z.union([
  z.object({ fiscalYear: z.number().int().min(1900).max(9999), reason: z.enum(HOLD_REASONS), note: z.string().max(2000).optional() }).strict(),
  z.object({ documentIds: z.array(id).min(1).max(1000), reason: z.enum(HOLD_REASONS), note: z.string().max(2000).optional() }).strict(),
])
const releaseInput = z.object({ holdId: z.string().uuid(), reason: z.string().min(1).max(2000) }).strict()
const setSettingsInput = z.object({ financialInstitution: z.boolean() }).strict()
const empty = z.object({}).strict()

// ── Who is calling ───────────────────────────────────────────────────────────

type Caller = { actor: ActorSnapshot; admin: boolean }

async function caller(port: ArchivePort, ctx: ToolContext): Promise<Caller> {
  if (ctx.principal.kind !== 'human') {
    throw new KernelError('no_person', 'The archive is used as a person (their own capability); this call runs as no person.')
  }
  const m = await port.member(ctx.principal.id)
  if (!m) throw new KernelError('permission_denied', 'Only members of the company use its archive.')
  return { actor: { id: ctx.principal.id, kind: 'human', name: m.name }, admin: m.admin }
}

async function admin(port: ArchivePort, ctx: ToolContext): Promise<Caller> {
  const c = await caller(port, ctx)
  if (!c.admin) throw new KernelError('permission_denied', 'Only the owner or an admin can do this in the archive.')
  return c
}

const KERNEL_CODE: Record<ArchiveErrorCode, KernelErrorCode> = {
  not_found: 'data_not_found',
  invalid: 'invalid_input',
  voided: 'data_conflict',
  already: 'data_conflict',
  shortening: 'data_conflict',
}

/** The archive's refusals as KernelErrors; `details.archive` carries the archive's own code. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof ArchiveError) throw new KernelError(KERNEL_CODE[err.code], err.message, { archive: err.code })
    throw err
  }
}

/** The document, if this caller may see it (a member only their own; others look like not there). */
async function visible(port: ArchivePort, c: Caller, docId: string): Promise<ArchiveDetailView> {
  const d = await run(() => port.get(docId))
  if (!c.admin && d.document.createdBy.id !== c.actor.id) throw new KernelError('data_not_found', `archived document ${docId} not found`, { archive: 'not_found' })
  return d
}

function bytesOf(b64: string): Uint8Array {
  const bytes = Buffer.from(b64, 'base64')
  if (bytes.byteLength === 0) throw new KernelError('invalid_input', 'The file is empty (or not base64).')
  return bytes
}

const MEMBER_READ = { roles: ['admin', 'member', 'agent'] }
const ADMIN_READ = { roles: ['admin', 'agent'] }
const MEMBER_WRITE = { roles: ['admin', 'member'] }
const ADMIN_WRITE = { roles: ['admin'] }

export function createArchiveTools(deps: { port: ArchivePort }): ToolDescriptor[] {
  const { port } = deps
  return [
    // ── Reads ──
    {
      name: 'archive.list',
      module: 'kernel',
      summary:
        'List archived documents (GoBD archive), newest first: number (A-YYYY-NNNNNN), filename, docType, counterparty, retention class, retainUntil, status (active | voided). Filters: year (fiscal year), docType, retentionClass, status, q (filename, number or counterparty). Pages with nextCursor. The owner and admins see every document; other members only the ones they archived.',
      auditClass: 'read',
      inputSchema: listInput,
      outputSchema: z.object({ items: z.array(documentSchema.extend({ docType: z.enum(DOC_TYPES), counterpartyName: z.string().nullable() })), nextCursor: z.string().nullable() }),
      permission: MEMBER_READ,
      handler: async (ctx, input) => {
        const i = listInput.parse(input)
        const c = await caller(port, ctx)
        return await run(() => port.list({ ...i, cursor: i.cursor ?? null, ...(c.admin ? {} : { createdBy: c.actor.id }) }))
      },
    },
    {
      name: 'archive.get',
      module: 'kernel',
      summary:
        'One archived document: the document (number, hash of the original, retention class and retainUntil, status), its current metadata, renditions (pdf, ocr_text, …), links and the legal holds that cover it. Members see only documents they archived.',
      auditClass: 'read',
      inputSchema: idInput,
      outputSchema: detailSchema,
      permission: MEMBER_READ,
      handler: async (ctx, input) => {
        const i = idInput.parse(input)
        return await visible(port, await caller(port, ctx), i.id)
      },
    },
    {
      name: 'archive.history',
      module: 'kernel',
      summary:
        'The full history of an archived document: every metadata version (who, when, why, the class decision’s evidence) and every archive ledger event about it with its chain hash. Nothing is ever overwritten. Members see only documents they archived.',
      auditClass: 'read',
      inputSchema: idInput,
      outputSchema: historySchema,
      permission: MEMBER_READ,
      handler: async (ctx, input) => {
        const i = idInput.parse(input)
        await visible(port, await caller(port, ctx), i.id)
        return await run(() => port.history(i.id))
      },
    },
    {
      name: 'archive.file',
      module: 'kernel',
      summary:
        'The bytes of an archived document (the original, or a rendition by renditionId) as base64, with filename, mime and size; checked against their hash on the way out. Up to 25 MB; a larger file is downloaded from the archive page. Members see only documents they archived.',
      auditClass: 'read',
      inputSchema: fileInput,
      outputSchema: z.object({ filename: z.string(), mime: z.string(), size: z.number(), base64: z.string() }),
      permission: MEMBER_READ,
      handler: async (ctx, input) => {
        const i = fileInput.parse(input)
        const d = await visible(port, await caller(port, ctx), i.id)
        const tooBig = () =>
          new KernelError('data_quota', `This file is larger than 25 MB; download it from the archive page (Ledger → Archive → ${d.document.number}).`, { archive: 'too_large' })
        if (!i.renditionId && d.document.size > ARCHIVE_FILE_INLINE_MAX) throw tooBig()
        const f = await run(() => port.readFile(i.id, i.renditionId))
        if (f.bytes.byteLength > ARCHIVE_FILE_INLINE_MAX) throw tooBig()
        return { filename: f.filename, mime: f.mime, size: f.bytes.byteLength, base64: Buffer.from(f.bytes).toString('base64') }
      },
    },
    {
      name: 'archive.counts',
      module: 'kernel',
      summary: 'How many documents the archive holds, by fiscal year, retention class and status. Owner or admin.',
      auditClass: 'read',
      inputSchema: empty,
      outputSchema: z.object({ counts: z.array(z.object({ year: z.number(), retentionClass: z.enum(ARCHIVED_CLASSES), status: z.enum(DOCUMENT_STATUSES), count: z.number() })) }),
      permission: ADMIN_READ,
      handler: async (ctx) => {
        await admin(port, ctx)
        return { counts: await run(() => port.counts()) }
      },
    },
    {
      name: 'archive.holds',
      module: 'kernel',
      summary:
        'Legal holds on the archive (an audit, an appeal, litigation): a fiscal year or listed documents, why, who set it, and whether and why it was released. While a hold is in force nothing it covers leaves the archive, even past its retention date. Owner or admin.',
      auditClass: 'read',
      inputSchema: holdsInput,
      outputSchema: z.object({ holds: z.array(holdSchema) }),
      permission: ADMIN_READ,
      handler: async (ctx, input) => {
        const i = holdsInput.parse(input)
        await admin(port, ctx)
        return { holds: await run(() => port.holds(i)) }
      },
    },
    {
      name: 'archive.settings',
      module: 'kernel',
      summary: 'The archive’s settings: whether the company is a credit or financial institution (its vouchers are then kept 10 years, not 8). Owner or admin.',
      auditClass: 'read',
      inputSchema: empty,
      outputSchema: settingsSchema,
      permission: ADMIN_READ,
      handler: async (ctx) => {
        await admin(port, ctx)
        return await run(() => port.settings())
      },
    },
    {
      name: 'archive.law',
      module: 'kernel',
      summary:
        'The retention law the archive keeps: each retention class with its period in years (as it applies to this company) and its legal basis (AO / HGB), and whether the company is a financial institution. Periods run from the end of the calendar year of the document date or its receipt, whichever is later (§ 147 (4) AO). Any member.',
      auditClass: 'read',
      inputSchema: empty,
      outputSchema: z.object({
        financialInstitution: z.boolean(),
        classes: z.array(z.object({ retentionClass: z.enum(ARCHIVED_CLASSES), years: z.number(), lawYears: z.number(), basis: z.string() })),
      }),
      permission: MEMBER_READ,
      handler: async (ctx) => {
        await caller(port, ctx)
        const { financialInstitution } = await run(() => port.settings())
        return {
          financialInstitution,
          classes: ARCHIVED_CLASSES.map((cls) => ({
            retentionClass: cls,
            years: cls === 'voucher' && financialInstitution ? FINANCIAL_INSTITUTION_VOUCHER_YEARS : RETENTION_LAW[cls].years,
            lawYears: RETENTION_LAW[cls].years,
            basis: RETENTION_LAW[cls].basis,
          })),
        }
      },
    },
    {
      name: 'archive.verify',
      module: 'kernel',
      summary:
        'Check the archive end to end: the archive ledger’s hash chain (numbering, every hash recomputed, the head) and every stored file (opens its seal and re-hashes it against its name). A broken chain or a bad file is reported (ok false), not thrown. Appends nothing. Owner or admin.',
      auditClass: 'read',
      inputSchema: empty,
      outputSchema: z.object({
        ledger: z.discriminatedUnion('ok', [
          z.object({ ok: z.literal(true), count: z.number(), headSeq: z.number(), headHash: z.string() }),
          z.object({ ok: z.literal(false), count: z.number(), firstBadSeq: z.number(), reason: z.string() }),
        ]),
        blobs: z.object({ ok: z.boolean(), checked: z.number(), bad: z.array(z.object({ sha256: z.string(), reason: z.string() })) }),
      }),
      permission: ADMIN_READ,
      handler: async (ctx) => {
        await admin(port, ctx)
        return await run(() => port.verify())
      },
    },

    // ── Mutations (nothing is ever deleted) ──
    {
      name: 'archive.put',
      module: 'kernel',
      summary:
        'Archive a document (GoBD): the bytes are kept sealed and unchangeable under the next number A-YYYY-NNNNNN until retainUntil (end of the year the period ends). Give the retention class and metadata (docType required). The same bytes archived before return that document (existing true). Part of the Professional plan. Any member; members later see only what they archived.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input, output) =>
        fact('activity_archive_put', { name: (output as { number?: string } | undefined)?.number ?? (input as { filename: string }).filename }),
      inputSchema: putInput,
      outputSchema: z.object({ documentId: z.string(), number: z.string(), retainUntil: z.string(), existing: z.boolean() }),
      permission: MEMBER_WRITE,
      handler: async (ctx, input) => {
        const i = putInput.parse(input)
        const c = await caller(port, ctx)
        await port.assertLedger()
        return await run(() =>
          port.put(c.actor, {
            bytes: bytesOf(i.base64),
            filename: i.filename,
            mime: i.mime,
            source: { kind: 'upload' },
            retentionClass: i.retentionClass,
            evidence: { by: 'person', userId: c.actor.id },
            metadata: i.metadata,
            ...(i.receivedAt ? { receivedAt: new Date(i.receivedAt) } : {}),
          }),
        )
      },
    },
    {
      name: 'archive.amend',
      module: 'kernel',
      summary:
        'Correct an archived document’s metadata or retention class with a reason: a new version, the old one stays in its history. A change that would end the retention earlier is refused (data_conflict, details.archive shortening); a voided document no longer changes. Owner or admin.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input, output) => fact('activity_archive_amend', { number: (output as { number?: string } | undefined)?.number ?? (input as { id: string }).id }),
      inputSchema: amendInput,
      outputSchema: z.object({ number: z.string(), version: z.number(), retainUntil: z.string() }),
      permission: ADMIN_WRITE,
      handler: async (ctx, input) => {
        const i = amendInput.parse(input)
        const c = await admin(port, ctx)
        const d = await visible(port, c, i.id)
        const r = await run(() => port.amend(c.actor, i.id, { reason: i.reason, ...(i.metadata ? { metadata: i.metadata } : {}), ...(i.retentionClass ? { retentionClass: i.retentionClass } : {}) }))
        return { number: d.document.number, ...r }
      },
    },
    {
      name: 'archive.void',
      module: 'kernel',
      summary:
        'Void an archived document with a reason (archived by mistake, a duplicate): it stays in the archive, its bytes and retention untouched, marked voided. Nothing is deleted. Owner or admin.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input, output) => fact('activity_archive_void', { number: (output as { number?: string } | undefined)?.number ?? (input as { id: string }).id }),
      inputSchema: voidInput,
      outputSchema: z.object({ number: z.string(), status: z.literal('voided') }),
      permission: ADMIN_WRITE,
      handler: async (ctx, input) => {
        const i = voidInput.parse(input)
        const c = await admin(port, ctx)
        const d = await visible(port, c, i.id)
        await run(() => port.void(c.actor, i.id, i.reason))
        return { number: d.document.number, status: 'voided' as const }
      },
    },
    {
      name: 'archive.link',
      module: 'kernel',
      summary: 'Link an archived document to another one (archive:<uuid>), a mail, a Drive file or a booking, with a relation. Links are only ever added. Owner or admin.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input, output) => fact('activity_archive_link', { number: (output as { number?: string } | undefined)?.number ?? (input as { id: string }).id }),
      inputSchema: linkInput,
      outputSchema: z.object({ number: z.string(), linkId: z.string() }),
      permission: ADMIN_WRITE,
      handler: async (ctx, input) => {
        const i = linkInput.parse(input)
        const c = await admin(port, ctx)
        const d = await visible(port, c, i.id)
        const r = await run(() => port.link(c.actor, i.id, i.toRef, i.relation))
        return { number: d.document.number, ...r }
      },
    },
    {
      name: 'archive.add_rendition',
      module: 'kernel',
      summary:
        'Add a rendition to an archived document (pdf, ocr_text, attachment, thumbnail, validation_report): kept next to the original, which never changes. Part of the Professional plan. Owner or admin.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input, output) => fact('activity_archive_add_rendition', { number: (output as { number?: string } | undefined)?.number ?? (input as { id: string }).id }),
      inputSchema: renditionInput,
      outputSchema: z.object({ number: z.string(), renditionId: z.string(), sha256: z.string() }),
      permission: ADMIN_WRITE,
      handler: async (ctx, input) => {
        const i = renditionInput.parse(input)
        const c = await admin(port, ctx)
        await port.assertLedger()
        const d = await visible(port, c, i.id)
        const r = await run(() => port.addRendition(c.actor, i.id, { bytes: bytesOf(i.base64), kind: i.kind, mime: i.mime, filename: i.filename }))
        return { number: d.document.number, ...r }
      },
    },
    {
      name: 'archive.hold',
      module: 'kernel',
      summary:
        'Put a legal hold on a fiscal year or on listed documents (audit, appeal, litigation, reservation, other) with an optional note: nothing it covers leaves the archive while it is in force, even past retainUntil. Owner or admin.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_archive_hold'),
      inputSchema: holdInput,
      outputSchema: z.object({ holdId: z.string() }),
      permission: ADMIN_WRITE,
      handler: async (ctx, input) => {
        const i = holdInput.parse(input)
        const c = await admin(port, ctx)
        const scope = 'fiscalYear' in i ? { fiscalYear: i.fiscalYear } : { documentIds: i.documentIds }
        return await run(() => port.hold(c.actor, scope, i.reason, i.note ?? null))
      },
    },
    {
      name: 'archive.release',
      module: 'kernel',
      summary: 'Release a legal hold with a reason (the audit is closed, the appeal decided). The hold stays on record as released. Owner or admin.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_archive_release'),
      inputSchema: releaseInput,
      outputSchema: z.object({ holdId: z.string(), released: z.literal(true) }),
      permission: ADMIN_WRITE,
      handler: async (ctx, input) => {
        const i = releaseInput.parse(input)
        const c = await admin(port, ctx)
        await run(() => port.release(c.actor, i.holdId, i.reason))
        return { holdId: i.holdId, released: true as const }
      },
    },
    {
      name: 'archive.set_settings',
      module: 'kernel',
      summary:
        'Say whether the company is a credit or financial institution. Switched on, its vouchers are kept 10 years instead of 8 and every archived voucher’s retainUntil moves later (extended = how many); switched off, nothing already set gets shorter. Owner or admin.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_archive_set_settings'),
      inputSchema: setSettingsInput,
      outputSchema: z.object({ financialInstitution: z.boolean(), extended: z.number() }),
      permission: ADMIN_WRITE,
      handler: async (ctx, input) => {
        const i = setSettingsInput.parse(input)
        const c = await admin(port, ctx)
        return await run(() => port.setSettings(c.actor, i))
      },
    },
  ]
}
