import { z } from 'zod'
import type { CompanyMail, SendMailInput } from '../company-mail'
import type { RateLimiter } from '../api-send'
import type { MessageEventRow, MessageRow } from '../../../../../modules/email/platform/store'
import { V1Error, type V1Key } from './http'
import { fromAllowed } from '../../api-keys/mail-scopes'

/**
 * POST /api/v1/emails and /emails/batch (Owlery's email-service sendEmail),
 * framework-free so the spec runs it with fakes. One mail may have several To,
 * Cc and Bcc (everyone but Bcc in its headers), attachments, extra headers, and
 * answer a logged mail (inReplyToId). Suppressed addresses are left out; with
 * no To left the mail is logged "suppressed" and not sent. A templateId sends
 * a saved template (Email › Templates); the first To's contact variables
 * (unsubscribe_url …) are filled in, the caller's variables win.
 */

const MAX_SCHEDULE_MS = 30 * 24 * 60 * 60 * 1000
/** As the webmail (modules/email/inbox/compose.ts): 50 recipients, 25 MB of attachments. */
export const MAX_RECIPIENTS = 50
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_BATCH = 100

/** Headers the mail itself sets; a caller may not replace them. */
const RESERVED_HEADERS = new Set([
  'from',
  'to',
  'cc',
  'bcc',
  'subject',
  'reply-to',
  'sender',
  'date',
  'message-id',
  'in-reply-to',
  'references',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
  'return-path',
])
const HEADER_NAME = /^[!-9;-~]+$/

const address = z.string().trim().toLowerCase().pipe(z.email())
const addressList = z.union([address, z.array(address).max(MAX_RECIPIENTS)])
const BASE64 = /^[A-Za-z0-9+/\r\n]*={0,2}$/

export const v1SendSchema = z
  .object({
    to: addressList,
    /** One of the company's senders; omitted = the default sender. */
    from: address.optional(),
    subject: z.string().min(1).max(998).optional(),
    cc: addressList.optional(),
    bcc: addressList.optional(),
    replyTo: z.union([address, z.array(address).max(1, 'one reply-to address')]).optional(),
    text: z.string().min(1).optional(),
    html: z.string().min(1).optional(),
    scheduledAt: z.iso
      .datetime({ offset: true })
      .refine((v) => new Date(v).getTime() - Date.now() <= MAX_SCHEDULE_MS, 'must be within the next 30 days')
      .optional(),
    templateId: z.uuid().optional(),
    variables: z.record(z.string().max(100), z.string().max(10_000)).optional(),
    attachments: z
      .array(
        z
          .object({
            filename: z.string().trim().min(1).max(255),
            /** Base64. */
            content: z.string().regex(BASE64, 'must be base64'),
            contentType: z.string().max(255).optional(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    headers: z.record(z.string().max(100), z.string().max(2000)).optional(),
    /** The id of a mail this one answers (from POST /api/v1/emails or GET /api/v1/emails). */
    inReplyToId: z.uuid().optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (!b.templateId) {
      if (!b.subject) ctx.addIssue({ code: 'custom', path: ['subject'], message: 'required (or send a templateId)' })
      if (!b.text && !b.html) ctx.addIssue({ code: 'custom', path: ['text'], message: 'text or html is required (or send a templateId)' })
      if (b.variables) ctx.addIssue({ code: 'custom', path: ['variables'], message: 'only with a templateId' })
    } else {
      for (const k of ['text', 'html'] as const) if (b[k] !== undefined) ctx.addIssue({ code: 'custom', path: [k], message: 'leave it out when sending a templateId' })
    }
    const n = list(b.to).length + list(b.cc).length + list(b.bcc).length
    if (n > MAX_RECIPIENTS) ctx.addIssue({ code: 'custom', path: ['to'], message: `at most ${MAX_RECIPIENTS} recipients in all` })
    for (const name of Object.keys(b.headers ?? {})) {
      if (!HEADER_NAME.test(name)) ctx.addIssue({ code: 'custom', path: ['headers', name], message: 'not a header name' })
      else if (RESERVED_HEADERS.has(name.toLowerCase())) ctx.addIssue({ code: 'custom', path: ['headers', name], message: 'set by the mail itself; use the field instead' })
    }
    const bytes = (b.attachments ?? []).reduce((sum, a) => sum + Math.floor((a.content.replace(/[\r\n=]/g, '').length * 3) / 4), 0)
    if (bytes > MAX_ATTACHMENT_BYTES) ctx.addIssue({ code: 'custom', path: ['attachments'], message: 'at most 25 MB of attachments' })
  })

export type V1SendInput = z.infer<typeof v1SendSchema>

export const v1BatchSchema = z.object({ emails: z.array(z.unknown()).min(1).max(MAX_BATCH) }).strict()

function list(v: string | string[] | undefined): string[] {
  if (v === undefined) return []
  return Array.isArray(v) ? v : [v]
}

export type V1SendDeps = {
  mail: Pick<CompanyMail, 'isConfigured' | 'send'>
  /** Renders a saved template (TemplateError / TemplateRenderError when it cannot). */
  renderTemplate(templateId: string, variables: Record<string, string>, subject?: string): Promise<{ subject: string; html: string; text: string }>
  /** The mail variables of the contact with this address (any list), {} when there is none. */
  contactVariables(email: string): Promise<Record<string, string>>
  htmlToText(html: string): string
  limiter: RateLimiter
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** One mail. Returns Owlery's { id, status } (status: sent | scheduled | suppressed). */
export async function v1SendOne(deps: V1SendDeps, key: V1Key, input: V1SendInput): Promise<{ id: string; status: string }> {
  const rate = deps.limiter.take(key.id)
  if (!rate.ok) throw new V1Error(429, `Too many mails from this key. Retry in ${rate.retryAfterSec}s.`, 'RATE_LIMITED', { retryAfter: rate.retryAfterSec })
  // A key limited to one sender domain sends only From an address on it (no default sender), as on /api/mail/send.
  if (!fromAllowed(key.mailDomain ?? null, input.from)) {
    throw new V1Error(403, `This key may only send from an address on ${key.mailDomain}: set "from" to one.`, 'DOMAIN_RESTRICTED')
  }
  if (!(await deps.mail.isConfigured())) throw new V1Error(503, 'Email delivery is not configured yet. The owner sets it up under Email › Setup.', 'MAIL_NOT_CONFIGURED')

  const to = list(input.to)
  const first = to[0]
  if (!first) throw new V1Error(400, 'Validation failed', 'VALIDATION_ERROR', { fields: { to: 'at least one address' } })

  let content: { subject: string; html: string; text: string }
  if (input.templateId) {
    const variables = { ...(await deps.contactVariables(first)), ...(input.variables ?? {}) }
    content = await deps.renderTemplate(input.templateId, variables, input.subject)
  } else {
    const html = input.html ?? `<p>${escapeHtml(input.text!).replace(/\r?\n/g, '<br>')}</p>`
    content = { subject: input.subject!, html, text: input.text ?? deps.htmlToText(html) }
  }

  const send: SendMailInput = {
    to: first,
    subject: content.subject,
    html: content.html,
    text: content.text,
    source: 'api',
    apiKey: { id: key.id, name: key.name },
    ...(to.length > 1 ? { moreTo: to.slice(1) } : {}),
    ...(input.cc ? { cc: list(input.cc) } : {}),
    ...(input.bcc ? { bcc: list(input.bcc) } : {}),
    ...(input.replyTo ? { replyTo: list(input.replyTo)[0]! } : {}),
    ...(input.from ? { from: input.from } : {}),
    ...(input.templateId ? { templateId: input.templateId } : {}),
    ...(input.scheduledAt ? { scheduledAt: new Date(input.scheduledAt) } : {}),
    ...(input.headers ? { headers: Object.entries(input.headers).map(([name, value]) => ({ name, value })) } : {}),
    ...(input.attachments ? { attachments: input.attachments.map((a) => ({ filename: a.filename, content: a.content.replace(/[\r\n]/g, ''), ...(a.contentType ? { contentType: a.contentType } : {}) })) } : {}),
    ...(input.inReplyToId ? { inReplyTo: input.inReplyToId } : {}),
  }
  const result = await deps.mail.send(send)
  return { id: result.id, status: result.status }
}

/** A logged mail as GET /api/v1/emails/:id shows it; the body only for mail sent through the API. */
export function serializeEmail(m: MessageRow, events?: MessageEventRow[]) {
  const recipients = m.recipients ?? { to: [m.toAddress], cc: [], bcc: [] }
  return {
    id: m.id,
    from: m.fromAddress,
    to: recipients.to,
    cc: recipients.cc,
    bcc: recipients.bcc,
    replyTo: m.replyTo ? [m.replyTo] : [],
    subject: m.subject,
    status: m.status,
    source: m.source,
    templateId: m.templateId,
    inReplyToId: m.inReplyTo,
    attachments: (m.attachments ?? []).map((a) => ({ filename: a.filename, ...(a.contentType ? { contentType: a.contentType } : {}) })),
    scheduledAt: m.scheduledAt?.toISOString() ?? null,
    error: m.error,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
    ...(m.source === 'api' && m.contentStored ? { html: m.html, text: m.text } : {}),
    ...(events ? { events: events.map((e) => ({ status: e.status, at: e.occurredAt.toISOString(), detail: e.detail })) } : {}),
  }
}
