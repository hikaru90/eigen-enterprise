import { z } from 'zod'
import type { ContactRow, ListView } from '../../../../../modules/email/platform/flows/service'
import type { DomainView } from '../../../../../modules/email/platform/service'

/**
 * Owlery's contact books, contacts and domains as the v1 API shows them (its
 * field names, so an Owlery client reads them unchanged), plus eigenEnterprise's
 * own (status, publicSignup, the confirmation mail as a template).
 */

const property = z.union([z.string().max(10_000), z.number(), z.boolean(), z.null()])
export const propertiesSchema = z.record(z.string().max(64), property)

export const bookCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    emoji: z.string().max(16).optional(),
    /** Owlery's variables: the custom fields its contacts carry. */
    variables: z.array(z.string().max(64)).max(50).optional(),
    description: z.string().max(2000).optional(),
    /** Owlery creates books with double opt-in on; false turns it off. */
    doubleOptInEnabled: z.boolean().optional(),
  })
  .strict()

export const bookPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    emoji: z.string().max(16).nullable().optional(),
    description: z.string().max(2000).nullable().optional(),
    properties: z.record(z.string().max(64), z.unknown()).optional(),
    variables: z.array(z.string().max(64)).max(50).optional(),
    publicSignup: z.boolean().optional(),
    doubleOptInEnabled: z.boolean().optional(),
    /** One of the senders; null or "" = the default sender. */
    doubleOptInFrom: z.string().max(320).nullable().optional(),
    /** "" = the template's or the built-in subject. */
    doubleOptInSubject: z.string().max(998).nullable().optional(),
    /** The confirmation mail as HTML with {{ confirm_url }} (or Owlery's {{doubleOptInUrl}}). */
    doubleOptInContent: z.string().max(500_000).optional(),
    /** Or a saved template (e.g. one designed in the builder) with {{ confirm_url }}; null = the built-in mail. */
    doubleOptInTemplateId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine((b) => !(b.doubleOptInContent !== undefined && b.doubleOptInTemplateId !== undefined), {
    message: 'Send doubleOptInContent or doubleOptInTemplateId, not both.',
    path: ['doubleOptInContent'],
  })

export const contactInputSchema = z
  .object({
    email: z.string().trim().min(3).max(320),
    firstName: z.string().max(200).optional(),
    lastName: z.string().max(200).optional(),
    properties: propertiesSchema.optional(),
    subscribed: z.boolean().optional(),
    /** Caller-verified address (your own double opt-in): no confirmation mail, stored subscribed. */
    emailConfirmed: z.boolean().optional(),
  })
  .strict()

export const contactPatchSchema = z
  .object({
    email: z.string().trim().min(3).max(320).optional(),
    firstName: z.string().max(200).nullable().optional(),
    lastName: z.string().max(200).nullable().optional(),
    properties: propertiesSchema.optional(),
    subscribed: z.boolean().optional(),
  })
  .strict()

export const bulkAddSchema = z.object({ contacts: z.array(contactInputSchema).max(1000) }).strict()

export const bulkDeleteSchema = z.union([
  z.object({ contactIds: z.array(z.string()).min(1).max(1000) }).strict(),
  z.object({ emails: z.array(z.string()).min(1).max(1000) }).strict(),
])

/** API properties as contact properties: text kept, numbers and true/false as text, null removes. */
export function propertiesIn(p: Record<string, string | number | boolean | null> | undefined): Record<string, string> | undefined {
  if (!p) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(p)) out[k] = v === null ? '' : String(v)
  return out
}

export function bookOut(l: ListView) {
  return {
    id: l.id,
    name: l.name,
    emoji: l.emoji,
    description: l.description,
    variables: l.fields,
    properties: l.properties,
    doubleOptInEnabled: l.doubleOptIn,
    doubleOptInFrom: l.doiFrom,
    doubleOptInSubject: l.doiSubject,
    doubleOptInTemplateId: l.doiTemplateId,
    publicSignup: l.publicSignup,
    contactCount: l.total,
    subscribedCount: l.subscribed,
    pendingCount: l.pending,
    unsubscribedCount: l.unsubscribed,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
  }
}

export function contactV1(c: ContactRow) {
  return {
    id: c.id,
    contactBookId: c.listId,
    email: c.email,
    firstName: c.firstName,
    lastName: c.lastName,
    properties: c.properties,
    subscribed: c.status === 'subscribed',
    status: c.status,
    unsubscribeReason: c.unsubscribeReason,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  }
}

export function domainOut(d: DomainView) {
  return {
    id: d.id,
    name: d.name,
    status: d.status,
    region: d.region,
    sendable: d.sendable,
    dkimStatus: d.dkimStatus,
    mailFromStatus: d.mailFromStatus,
    dmarcAdded: d.dmarcAdded,
    tracking: d.tracking,
    receiving: d.receiving,
    isVerifying: d.isVerifying,
    error: d.errorMessage,
    records: d.records,
    lastCheckedAt: d.lastCheckedAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
  }
}
