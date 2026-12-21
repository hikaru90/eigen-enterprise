import { z } from 'zod'
export type { ActorSnapshot } from '$lib/server/ledger/types'

/** Retention classes that are archived (each has a period in RETENTION_LAW). */
export const ARCHIVED_CLASSES = ['voucher', 'business_letter', 'books', 'tax_other'] as const
export type ArchivedClass = (typeof ARCHIVED_CLASSES)[number]

/** Everything the class decision can answer: carriers and not-required documents are never archived. */
export const RETENTION_DECISIONS = [...ARCHIVED_CLASSES, 'carrier', 'not_required'] as const
export type RetentionDecision = (typeof RETENTION_DECISIONS)[number]

export const DOC_TYPES = [
  'invoice_in',
  'invoice_out',
  'credit_note',
  'receipt',
  'bank_statement',
  'contract',
  'offer',
  'order',
  'order_confirmation',
  'complaint',
  'letter_in',
  'letter_out',
  'payroll',
  'assessment_notice',
  'tax_return',
  'annual_statement',
  'procedure_doc',
  'other',
] as const
export type DocType = (typeof DOC_TYPES)[number]

export const RENDITION_KINDS = ['pdf', 'ocr_text', 'attachment', 'thumbnail', 'validation_report'] as const
export type RenditionKind = (typeof RENDITION_KINDS)[number]

export const HOLD_REASONS = ['audit', 'appeal', 'litigation', 'reservation', 'other'] as const
export type HoldReason = (typeof HOLD_REASONS)[number]

export const DOCUMENT_STATUSES = ['active', 'voided'] as const
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number]

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const money = z.string().regex(/^-?\d+\.\d{2}$/, 'an amount as a string with two decimals')

export const archiveMetadataSchema = z
  .object({
    docType: z.enum(DOC_TYPES),
    direction: z.enum(['in', 'out', 'internal']).optional(),
    counterparty: z.object({ name: z.string().min(1), vatId: z.string().optional(), contactId: z.string().optional() }).strict().optional(),
    documentDate: isoDate.optional(),
    number: z.string().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    amounts: z.array(z.object({ rate: z.string(), net: money, tax: money, gross: money }).strict()).optional(),
    dueDate: isoDate.optional(),
    tags: z.array(z.string()).optional(),
    note: z.string().optional(),
  })
  .strict()
export type ArchiveMetadata = z.infer<typeof archiveMetadataSchema>

export const archiveSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upload') }).strict(),
  z.object({ kind: z.literal('mail'), messageId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('drive'), fileId: z.string().min(1), revisionId: z.string().min(1).optional() }).strict(),
  z.object({ kind: z.literal('module'), moduleId: z.string().min(1), ref: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('accounting'), ref: z.string().min(1) }).strict(),
])
export type ArchiveSource = z.infer<typeof archiveSourceSchema>

/** Who decided the retention class: a person, a module, or the decision model (with its confidence). */
export const classEvidenceSchema = z.discriminatedUnion('by', [
  z.object({ by: z.literal('person'), userId: z.string().min(1) }).strict(),
  z.object({ by: z.literal('module'), moduleId: z.string().min(1) }).strict(),
  z
    .object({
      by: z.literal('decision'),
      kind: z.string().min(1),
      kindVersion: z.string().min(1),
      model: z.string().min(1),
      confidence: z.number().min(0).max(1),
    })
    .strict(),
])
export type ClassEvidence = z.infer<typeof classEvidenceSchema>

/**
 * What the archive refuses, typed so its callers (the kernel's archive tools) map it to a code without
 * reading the message: not_found (no such document/rendition/hold), invalid (the input breaks a rule),
 * voided (the document is voided), already (voided or released before), shortening (the change would
 * end a retention period earlier: four eyes, not this path).
 */
export const ARCHIVE_ERROR_CODES = ['not_found', 'invalid', 'voided', 'already', 'shortening'] as const
export type ArchiveErrorCode = (typeof ARCHIVE_ERROR_CODES)[number]

export class ArchiveError extends Error {
  readonly code: ArchiveErrorCode
  constructor(code: ArchiveErrorCode, message: string) {
    super(message)
    this.name = 'ArchiveError'
    this.code = code
  }
}
