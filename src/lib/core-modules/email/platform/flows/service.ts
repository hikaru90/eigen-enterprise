import type { OwleryService } from '../../owlery/service'
import type { JobRow } from '../store'
import { randomBytes, randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, ilike, inArray, lt, or, type SQL } from 'drizzle-orm'
import type { DbHandle } from '$lib/kernel/db-stores'
import type { AppDatabase } from '$lib/server/db/context'
import {
  mailContactLists,
  mailContacts,
  mailFlowEnrollments,
  mailFlowLog,
  mailFlows,
  type ContactStatus,
  type FlowLogEvent,
  type FlowStatus,
  type UnsubscribeReason,
} from '$lib/server/db/email-contacts.schema'
import { normalizeEmail } from '../suppression'
import { TemplateRenderError, type TemplateService } from '../templates/service'
import { escapeHtml, substitute } from '../templates/variables'
import {
  chainGraph,
  chainIndex,
  chainSteps,
  defaultFlowGraph,
  END_NODE_ID,
  entryNodeId,
  flowGraph,
  flowSteps,
  graphProblems,
  nextAction,
  type FlowGraph,
} from './engine'

/**
 * Contacts and flows (plan/phase-polish-1.md P-6, E-P3; Owlery's contact
 * books, contact service, double opt-in and flow engine). Lists hold contacts;
 * a contact on a double-opt-in list is "pending" until it clicks the emailed
 * link. A flow starts for every contact that becomes subscribed on its trigger
 * list and runs its graph on the email module's background jobs (job kind
 * flow_step); a bulk add runs as job kind contact_bulk_add.
 */

export const FLOW_STEP_JOB = 'flow_step'
export const CONTACT_BULK_JOB = 'contact_bulk_add'
/** A confirmation link works this long after its mail went out (Owlery's DOUBLE_OPT_IN_EXPIRY_MS). */
export const CONFIRM_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** Owlery's bulk endpoint limit. */
export const BULK_MAX = 1000

export type ContactListRow = typeof mailContactLists.$inferSelect
export type ContactRow = typeof mailContacts.$inferSelect
export type FlowRow = typeof mailFlows.$inferSelect
export type EnrollmentRow = typeof mailFlowEnrollments.$inferSelect
export type FlowLogRow = typeof mailFlowLog.$inferSelect
export type ListView = ContactListRow & { subscribed: number; pending: number; unsubscribed: number; total: number }

export class AudienceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AudienceError'
  }
}

export type AudienceDeps = {
  db: DbHandle
  owlery: OwleryService
  templates: TemplateService
  /** Enqueue a background job (EmailStore.enqueueJob). */
  enqueue: (kind: string, payload: Record<string, unknown>, runAt: Date, dedupeKey?: string) => Promise<void>
  /** This server's public origin, for unsubscribe and confirm links (ORIGIN). */
  origin: () => string
  /** Whether an address is one of the senders (Email › Senders), for a list's confirmation sender. */
  isSender?: (address: string) => Promise<boolean>
  now?: () => Date
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+$/
/** A custom field is a variable name: {{ name }} must be able to reach it. */
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const RESERVED_FIELDS = new Set(['email', 'firstName', 'lastName', 'unsubscribe_url', 'confirm_url', 'doubleOptInUrl', 'content'])

/**
 * One pending job per wait (a job may enqueue the next one while it still
 * runs, so the key names the node and its time; runEnrollment is safe to run
 * twice — it acts on the enrollment's stored state).
 */
const waitKey = (enrollmentId: string, nodeId: string, until: Date) => `flow:${enrollmentId}:${nodeId}:${until.toISOString()}`

export type ContactProperties = Record<string, string>

export type NewContact = {
  email: string
  firstName?: string | null
  lastName?: string | null
  properties?: ContactProperties
  /** false: stored (or set) unsubscribed, no mail (Owlery's explicit unsubscribe). */
  subscribed?: boolean
  /**
   * The caller already verified the address through its own double opt-in
   * (Owlery 4192fe1): a new contact is stored subscribed without the
   * confirmation mail; a pending one is confirmed. Never re-subscribes an
   * unsubscribed contact.
   */
  emailConfirmed?: boolean
}

export type AddContactResult = {
  contact: ContactRow
  created: boolean
  /** The confirmation mail went out (double-opt-in list). */
  doiSent: boolean
  /** Why the confirmation mail did not go out; the contact is saved (pending) anyway. */
  doiError: string | null
}

export type ContactPatch = {
  email?: string
  firstName?: string | null
  lastName?: string | null
  /** Merged into the stored properties; an empty string value removes that property. */
  properties?: ContactProperties
  /** true re-subscribes (an admin's act), false unsubscribes. */
  subscribed?: boolean
}

export type ListPatch = {
  name?: string
  description?: string | null
  doubleOptIn?: boolean
  publicSignup?: boolean
  emoji?: string | null
  fields?: string[]
  properties?: Record<string, unknown>
}

export type DoubleOptInMail = {
  /** One of the senders; null = the default sender. */
  from: string | null
  /** null = the template's subject, or the built-in "Please confirm: <list>". */
  subject: string | null
  /** A template with {{ confirm_url }} in it; null = the built-in mail. */
  templateId: string | null
}

export type ContactPage = { items: ContactRow[]; nextCursor: string | null }

function encodeCursor(c: ContactRow): string {
  return Buffer.from(`${c.createdAt.toISOString()}|${c.id}`).toString('base64url')
}

function decodeCursor(cursor: string): { at: Date; id: string } {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8')
  const bar = raw.indexOf('|')
  const at = new Date(raw.slice(0, bar))
  const id = raw.slice(bar + 1)
  if (bar < 0 || Number.isNaN(at.getTime()) || !UUID.test(id)) throw new AudienceError('That page cursor is not valid; start from the first page.')
  return { at, id }
}

/** Custom field names: trimmed, unique, each a variable name and none of the built-in ones. */
export function normalizeFields(fields: string[]): string[] {
  const out: string[] = []
  for (const raw of fields) {
    const f = raw.trim()
    if (!f) continue
    if (!FIELD_NAME.test(f)) throw new AudienceError(`"${f}" cannot be a field name: use letters, digits and _ (starting with a letter), like company or plan_name.`)
    if (RESERVED_FIELDS.has(f)) throw new AudienceError(`"${f}" is built in; every contact has it already.`)
    if (!out.includes(f)) out.push(f)
  }
  if (out.length > 50) throw new AudienceError('A list has at most 50 custom fields.')
  return out
}

/** Contact properties as mail variables: string values only, names checked. */
export function normalizeProperties(props: Record<string, unknown>): ContactProperties {
  const out: ContactProperties = {}
  for (const [k, v] of Object.entries(props)) {
    if (!FIELD_NAME.test(k)) throw new AudienceError(`"${k}" cannot be a property name: use letters, digits and _ (starting with a letter).`)
    if (v === null || v === undefined) continue
    if (typeof v === 'string') out[k] = v.slice(0, 10_000)
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v)
    else throw new AudienceError(`The property "${k}" must be text, a number or true/false.`)
  }
  return out
}

export class AudienceService {
  constructor(private readonly deps: AudienceDeps) {}

  private async db(): Promise<AppDatabase> {
    return typeof this.deps.db === 'function' ? await this.deps.db() : this.deps.db
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  // ─── links ─────────────────────────────────────────────────────────────────

  unsubscribeUrl(token: string): string {
    return `${this.deps.origin()}/mail/unsubscribe/${token}`
  }

  oneClickUrl(token: string): string {
    return `${this.deps.origin()}/api/mail/unsubscribe/${token}`
  }

  confirmUrl(token: string): string {
    return `${this.deps.origin()}/mail/confirm/${token}`
  }

  /** RFC 8058 one-click unsubscribe headers for mail to a contact. */
  unsubscribeHeaders(token: string): { name: string; value: string }[] {
    return [
      { name: 'List-Unsubscribe', value: `<${this.oneClickUrl(token)}>` },
      { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
    ]
  }

  /** A contact's mail variables: its properties, email, names and the unsubscribe link. */
  variablesFor(contact: ContactRow): Record<string, string> {
    return {
      ...contact.properties,
      email: contact.email,
      ...(contact.firstName ? { firstName: contact.firstName } : {}),
      ...(contact.lastName ? { lastName: contact.lastName } : {}),
      unsubscribe_url: this.unsubscribeUrl(contact.token),
    }
  }

  // ─── lists (Owlery's contact books) ────────────────────────────────────────

  async listLists(search?: string): Promise<ListView[]> {
    const db = await this.db()
    const q = search?.trim()
    const lists = await db
      .select()
      .from(mailContactLists)
      .where(q ? ilike(mailContactLists.name, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) : undefined)
      .orderBy(asc(mailContactLists.createdAt))
    const counts = await db
      .select({ listId: mailContacts.listId, status: mailContacts.status, n: count() })
      .from(mailContacts)
      .groupBy(mailContacts.listId, mailContacts.status)
    return lists.map((l) => {
      const of = (s: ContactStatus) => counts.find((c) => c.listId === l.id && c.status === s)?.n ?? 0
      const subscribed = of('subscribed')
      const pending = of('pending')
      const unsubscribed = of('unsubscribed')
      return { ...l, subscribed, pending, unsubscribed, total: subscribed + pending + unsubscribed }
    })
  }

  async getList(id: string): Promise<ContactListRow> {
    if (!UUID.test(id)) throw new AudienceError('That list does not exist (any more).')
    const [row] = await (await this.db()).select().from(mailContactLists).where(eq(mailContactLists.id, id)).limit(1)
    if (!row) throw new AudienceError('That list does not exist (any more).')
    return row
  }

  /** The list, or null when there is none with this id (the API's 404). */
  async findList(id: string): Promise<ContactListRow | null> {
    if (!UUID.test(id)) return null
    const [row] = await (await this.db()).select().from(mailContactLists).where(eq(mailContactLists.id, id)).limit(1)
    return row ?? null
  }

  /** One list with its counts (Owlery's getContactBook with contactCount). */
  async getListView(id: string): Promise<ListView> {
    await this.getList(id)
    const found = (await this.listLists()).find((l) => l.id === id)
    if (!found) throw new AudienceError('That list does not exist (any more).')
    return found
  }

  async createList(
    input: { name: string; doubleOptIn: boolean; emoji?: string | null; fields?: string[]; description?: string | null },
    createdBy: string,
  ): Promise<ContactListRow> {
    if (!input.name.trim()) throw new AudienceError('Give the list a name.')
    const [row] = await (await this.db())
      .insert(mailContactLists)
      .values({
        name: input.name.trim(),
        doubleOptIn: input.doubleOptIn,
        description: input.description?.trim() || null,
        emoji: input.emoji?.trim() || null,
        fields: normalizeFields(input.fields ?? []),
        createdBy,
      })
      .returning()
    if (!row) throw new Error('mail_contact_lists insert returned no row')
    return row
  }

  /** Saves the given settings; what is left out stays as it is. */
  async updateList(id: string, patch: ListPatch): Promise<ContactListRow> {
    await this.getList(id)
    if (patch.name !== undefined && !patch.name.trim()) throw new AudienceError('Give the list a name.')
    const [row] = await (await this.db())
      .update(mailContactLists)
      .set({
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.description !== undefined ? { description: patch.description?.trim() || null } : {}),
        ...(patch.doubleOptIn !== undefined ? { doubleOptIn: patch.doubleOptIn } : {}),
        ...(patch.publicSignup !== undefined ? { publicSignup: patch.publicSignup } : {}),
        ...(patch.emoji !== undefined ? { emoji: patch.emoji?.trim() || null } : {}),
        ...(patch.fields !== undefined ? { fields: normalizeFields(patch.fields) } : {}),
        ...(patch.properties !== undefined ? { properties: patch.properties } : {}),
        updatedAt: new Date(),
      })
      .where(eq(mailContactLists.id, id))
      .returning()
    if (!row) throw new AudienceError('That list does not exist (any more).')
    return row
  }

  /** A copy of the list and its settings, without its contacts (Owlery's duplicateContactBook). */
  async duplicateList(id: string, createdBy: string): Promise<ContactListRow> {
    const l = await this.getList(id)
    const [row] = await (await this.db())
      .insert(mailContactLists)
      .values({
        name: `${l.name} (copy)`,
        description: l.description,
        doubleOptIn: l.doubleOptIn,
        publicSignup: false,
        emoji: l.emoji,
        fields: l.fields,
        properties: l.properties,
        doiFrom: l.doiFrom,
        doiSubject: l.doiSubject,
        doiTemplateId: l.doiTemplateId,
        createdBy,
      })
      .returning()
    if (!row) throw new Error('mail_contact_lists insert returned no row')
    return row
  }

  async deleteList(id: string): Promise<void> {
    await (await this.db()).delete(mailContactLists).where(eq(mailContactLists.id, id))
  }

  // ─── the confirmation mail (Owlery's per-book double opt-in mail) ──────────

  /**
   * Sets a list's confirmation mail: sender, subject and the template it is
   * built from. The template must carry the confirmation link ({{ confirm_url }},
   * or Owlery's {{ doubleOptInUrl }}), or nobody could ever confirm.
   */
  async setDoubleOptInMail(listId: string, mail: DoubleOptInMail): Promise<ContactListRow> {
    await this.getList(listId)
    const from = mail.from?.trim().toLowerCase() || null
    if (from) {
      if (!ADDRESS.test(from)) throw new AudienceError(`"${mail.from}" is not an email address.`)
      if (!this.deps.isSender || !(await this.deps.isSender(from))) {
        throw new AudienceError(`${from} is not one of the senders; add it under Email › Senders first, or leave the sender empty for the default one.`)
      }
    }
    if (mail.templateId) {
      const t = await this.deps.templates.getTemplate(mail.templateId)
      const vars = await this.deps.templates.variablesOf(t)
      if (!vars.some((v) => v.name === 'confirm_url' || v.name === 'doubleOptInUrl')) {
        throw new AudienceError(`The template “${t.name}” has no confirmation link: put {{ confirm_url }} in it (a button’s link in the builder), or nobody could confirm.`)
      }
    }
    const subject = mail.subject?.trim() || null
    if (subject && subject.length > 998) throw new AudienceError('The subject is at most 998 characters.')
    const [row] = await (await this.db())
      .update(mailContactLists)
      .set({ doiFrom: from, doiSubject: subject, doiTemplateId: mail.templateId, updatedAt: new Date() })
      .where(eq(mailContactLists.id, listId))
      .returning()
    return row!
  }

  /**
   * A builder (owl) email for the list's confirmation mail, made from the
   * starter with the confirm button, and set as the list's confirmation mail.
   * Then it is designed in the builder like any marketing email.
   */
  async createDoubleOptInTemplate(listId: string, createdBy: string): Promise<{ templateId: string }> {
    const list = await this.getList(listId)
    const t = await this.deps.templates.createConfirmationTemplate(`${list.name} — confirmation`, createdBy)
    await this.setDoubleOptInMail(listId, { from: list.doiFrom, subject: list.doiSubject, templateId: t.id })
    return { templateId: t.id }
  }

  /**
   * Owlery's doubleOptInContent for the API: the confirmation mail as HTML
   * (with {{ confirm_url }} or {{ doubleOptInUrl }}). Kept as the list's own
   * HTML template: an HTML template already set is rewritten, otherwise a new one is made.
   */
  async setDoubleOptInHtml(listId: string, html: string, createdBy: string): Promise<ContactListRow> {
    const list = await this.getList(listId)
    const t = this.deps.templates
    const current = list.doiTemplateId ? await t.getTemplate(list.doiTemplateId) : null
    const target = current && current.format === 'html' ? current : await t.createTemplate({ name: `${list.name} — confirmation`, layoutId: null, format: 'html' }, createdBy)
    await t.updateTemplate(target.id, {
      name: target.name,
      subject: list.doiSubject ?? 'Please confirm your subscription',
      format: 'html',
      body: html,
      textBody: null,
      layoutId: null,
      sampleVariables: { confirm_url: 'https://example.com/confirm', doubleOptInUrl: 'https://example.com/confirm', unsubscribe_url: 'https://example.com/unsubscribe' },
    })
    return this.setDoubleOptInMail(listId, { from: list.doiFrom, subject: list.doiSubject, templateId: target.id })
  }

  // ─── contacts ──────────────────────────────────────────────────────────────

  /**
   * The first contact with this address on any list (Owlery's
   * findContactByEmailForTeam): an API send to a contact gets its variables
   * (unsubscribe_url …) without the caller passing them.
   */
  async findContactByEmail(email: string): Promise<ContactRow | null> {
    const address = normalizeEmail(email)
    if (!address) return null
    const [row] = await (await this.db())
      .select()
      .from(mailContacts)
      .where(eq(mailContacts.email, address))
      .orderBy(asc(mailContacts.createdAt))
      .limit(1)
    return row ?? null
  }

  async contacts(listId: string, status?: ContactStatus): Promise<ContactRow[]> {
    return (await this.db())
      .select()
      .from(mailContacts)
      .where(status ? and(eq(mailContacts.listId, listId), eq(mailContacts.status, status)) : eq(mailContacts.listId, listId))
      .orderBy(desc(mailContacts.createdAt))
      .limit(1000)
  }

  /** A page of a list's contacts, newest first, by email search and status (Owlery's listContacts). */
  async searchContacts(input: { listId: string; search?: string; status?: ContactStatus; limit?: number; cursor?: string }): Promise<ContactPage> {
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 500)
    const where: SQL[] = [eq(mailContacts.listId, input.listId)]
    const q = input.search?.trim()
    if (q) where.push(ilike(mailContacts.email, `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`))
    if (input.status) where.push(eq(mailContacts.status, input.status))
    if (input.cursor) {
      const c = decodeCursor(input.cursor)
      where.push(or(lt(mailContacts.createdAt, c.at), and(eq(mailContacts.createdAt, c.at), lt(mailContacts.id, c.id)))!)
    }
    const rows = await (await this.db())
      .select()
      .from(mailContacts)
      .where(and(...where))
      .orderBy(desc(mailContacts.createdAt), desc(mailContacts.id))
      .limit(limit + 1)
    const more = rows.length > limit
    const items = more ? rows.slice(0, limit) : rows
    return { items, nextCursor: more ? encodeCursor(items[items.length - 1]!) : null }
  }

  async getContact(id: string): Promise<ContactRow | null> {
    if (!UUID.test(id)) return null
    const [row] = await (await this.db()).select().from(mailContacts).where(eq(mailContacts.id, id)).limit(1)
    return row ?? null
  }

  /** A contact of this list, or an AudienceError (Owlery's getContactInContactBook). */
  async getContactInList(listId: string, contactId: string): Promise<ContactRow> {
    const c = await this.getContact(contactId)
    if (!c || c.listId !== listId) throw new AudienceError('That contact is not on this list (any more).')
    return c
  }

  async contactByToken(token: string): Promise<(ContactRow & { listName: string }) | null> {
    const [row] = await (await this.db())
      .select({ contact: mailContacts, listName: mailContactLists.name })
      .from(mailContacts)
      .innerJoin(mailContactLists, eq(mailContacts.listId, mailContactLists.id))
      .where(eq(mailContacts.token, token))
      .limit(1)
    return row ? { ...row.contact, listName: row.listName } : null
  }

  /**
   * Adds a contact (Owlery's addOrUpdateContact). On a double-opt-in list a new
   * contact is pending and gets the confirmation mail, unless `confirmed`
   * (imported by the owner with consent) or `emailConfirmed` (the caller's own
   * double opt-in); otherwise it is subscribed and enters the list's active
   * flows. `subscribed: false` stores it unsubscribed. An existing address is
   * updated, never duplicated, and never re-subscribed once unsubscribed; a
   * still-pending one gets the confirmation mail again.
   */
  async addContact(listId: string, input: NewContact, opts: { confirmed?: boolean } = {}): Promise<AddContactResult> {
    const list = await this.getList(listId)
    const email = normalizeEmail(input.email)
    if (!ADDRESS.test(email)) throw new AudienceError(`"${input.email}" is not an email address.`)
    const properties = input.properties ? normalizeProperties(input.properties) : undefined
    const preConfirmed = opts.confirmed === true || input.emailConfirmed === true
    const db = await this.db()
    const [existing] = await db
      .select()
      .from(mailContacts)
      .where(and(eq(mailContacts.listId, listId), eq(mailContacts.email, email)))
      .limit(1)

    if (existing) {
      let status = existing.status
      let reason = existing.unsubscribeReason
      if (input.subscribed === false && status !== 'unsubscribed') {
        status = 'unsubscribed'
        reason = 'UNSUBSCRIBED'
      } else if (status === 'pending' && preConfirmed && input.subscribed !== false) {
        status = 'subscribed'
      }
      const [row] = await db
        .update(mailContacts)
        .set({
          firstName: input.firstName?.trim() || existing.firstName,
          lastName: input.lastName?.trim() || existing.lastName,
          properties: { ...existing.properties, ...(properties ?? {}) },
          status,
          unsubscribeReason: reason,
          ...(status === 'subscribed' && existing.status === 'pending' ? { confirmedAt: this.now() } : {}),
          updatedAt: new Date(),
        })
        .where(eq(mailContacts.id, existing.id))
        .returning()
      const contact = row!
      if (contact.status === 'subscribed' && existing.status !== 'subscribed') await this.enrollInFlows(contact)
      if (contact.status === 'pending' && list.doubleOptIn) {
        const sent = await this.trySendConfirmation(contact, list)
        return { contact: sent.contact, created: false, ...sent.result }
      }
      return { contact, created: false, doiSent: false, doiError: null }
    }

    const unsubscribed = input.subscribed === false
    const pending = !unsubscribed && list.doubleOptIn && !preConfirmed
    const [contact] = await db
      .insert(mailContacts)
      .values({
        listId,
        email,
        firstName: input.firstName?.trim() || null,
        lastName: input.lastName?.trim() || null,
        properties: properties ?? {},
        status: unsubscribed ? 'unsubscribed' : pending ? 'pending' : 'subscribed',
        unsubscribeReason: unsubscribed ? 'UNSUBSCRIBED' : null,
        token: randomBytes(24).toString('base64url'),
        confirmedAt: unsubscribed || pending ? null : this.now(),
      })
      .returning()
    if (!contact) throw new Error('mail_contacts insert returned no row')
    if (pending) {
      const sent = await this.trySendConfirmation(contact, list)
      return { contact: sent.contact, created: true, ...sent.result }
    }
    if (contact.status === 'subscribed') await this.enrollInFlows(contact)
    return { contact, created: true, doiSent: false, doiError: null }
  }

  /**
   * Changes one contact (Owlery's updateContactInContactBook): address, names,
   * properties (merged; "" removes one), and the subscription — true
   * re-subscribes (the list's flows start), false unsubscribes.
   */
  async updateContact(id: string, patch: ContactPatch): Promise<ContactRow> {
    const existing = await this.getContact(id)
    if (!existing) throw new AudienceError('That contact does not exist (any more).')
    const db = await this.db()
    let email = existing.email
    if (patch.email !== undefined) {
      email = normalizeEmail(patch.email)
      if (!ADDRESS.test(email)) throw new AudienceError(`"${patch.email}" is not an email address.`)
      if (email !== existing.email) {
        const [taken] = await db
          .select({ id: mailContacts.id })
          .from(mailContacts)
          .where(and(eq(mailContacts.listId, existing.listId), eq(mailContacts.email, email)))
          .limit(1)
        if (taken) throw new AudienceError(`${email} is on this list already.`)
      }
    }
    let properties = existing.properties
    if (patch.properties !== undefined) {
      const merged: ContactProperties = { ...existing.properties }
      for (const [k, v] of Object.entries(normalizeProperties(patch.properties))) {
        if (v === '') delete merged[k]
        else merged[k] = v
      }
      properties = merged
    }
    const status: ContactStatus = patch.subscribed === undefined ? existing.status : patch.subscribed ? 'subscribed' : 'unsubscribed'
    const [row] = await db
      .update(mailContacts)
      .set({
        email,
        ...(patch.firstName !== undefined ? { firstName: patch.firstName?.trim() || null } : {}),
        ...(patch.lastName !== undefined ? { lastName: patch.lastName?.trim() || null } : {}),
        properties,
        status,
        unsubscribeReason: status === 'unsubscribed' ? (existing.status === 'unsubscribed' ? existing.unsubscribeReason : 'UNSUBSCRIBED') : null,
        ...(status === 'subscribed' && existing.status !== 'subscribed' ? { confirmedAt: this.now() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(mailContacts.id, id))
      .returning()
    const contact = row!
    if (contact.status === 'subscribed' && existing.status !== 'subscribed') await this.enrollInFlows(contact)
    return contact
  }

  /**
   * "email, first name, last name" per line, or a header line naming the
   * columns (email, firstName / first_name / first name, lastName / last_name /
   * last name, then any other column as a custom property of that name).
   * Imported people are subscribed directly (the owner has their consent).
   */
  async importContacts(listId: string, csv: string): Promise<{ added: number; updated: number; invalid: string[] }> {
    let added = 0
    let updated = 0
    const invalid: string[] = []
    let columns: string[] | null = null
    for (const raw of csv.split(/\r?\n/)) {
      const line = raw.trim()
      if (!line) continue
      const cells = line.split(/[,;\t]/).map((c) => c.trim())
      if (columns === null && cells[0]?.toLowerCase() === 'email') {
        columns = cells.map(importColumn)
        continue
      }
      const cols = columns ?? ['email', 'firstName', 'lastName']
      const row: Record<string, string> = {}
      cols.forEach((name, i) => {
        if (name && cells[i] !== undefined && cells[i] !== '') row[name] = cells[i]!
      })
      const email = row.email ?? ''
      if (!ADDRESS.test(email)) {
        invalid.push(line)
        continue
      }
      const { email: _e, firstName, lastName, ...properties } = row
      let out: AddContactResult
      try {
        out = await this.addContact(
          listId,
          { email, firstName: firstName ?? null, lastName: lastName ?? null, ...(Object.keys(properties).length > 0 ? { properties } : {}) },
          { confirmed: true },
        )
      } catch (err) {
        if (err instanceof AudienceError) {
          invalid.push(line)
          continue
        }
        throw err
      }
      if (out.created) added += 1
      else updated += 1
    }
    return { added, updated, invalid }
  }

  /**
   * Queues up to 1000 contacts to be added in the background (Owlery's
   * bulkAddContacts → CONTACT_BULK_ADD). Each one goes through addContact.
   */
  async bulkAddContacts(listId: string, contacts: NewContact[]): Promise<{ queued: number }> {
    await this.getList(listId)
    if (contacts.length > BULK_MAX) throw new AudienceError(`At most ${BULK_MAX} contacts at a time.`)
    if (contacts.length > 0) {
      await this.deps.enqueue(CONTACT_BULK_JOB, { listId, contacts }, this.now())
    }
    return { queued: contacts.length }
  }

  /** The bulk-add job: one contact after the other; a refused one is logged and skipped, never retried twice over. */
  async runBulkJob(job: JobRow): Promise<void> {
    const listId = job.payload.listId
    const contacts = job.payload.contacts
    if (typeof listId !== 'string' || !Array.isArray(contacts)) throw new Error('contact_bulk_add job without listId/contacts')
    let refused = 0
    let firstReason: string | null = null
    for (const c of contacts as NewContact[]) {
      try {
        await this.addContact(listId, c)
      } catch (err) {
        if (!(err instanceof AudienceError)) throw err
        refused += 1
        firstReason ??= err.message
      }
    }
    if (refused > 0) console.error('[email] bulk add refused contacts', { listId, refused, of: contacts.length, firstReason })
  }

  async removeContact(id: string): Promise<void> {
    await (await this.db()).delete(mailContacts).where(eq(mailContacts.id, id))
  }

  /** Removes contacts of one list by id or by address (Owlery's bulk delete); returns how many went. */
  async bulkRemoveContacts(listId: string, by: { ids: string[] } | { emails: string[] }): Promise<number> {
    await this.getList(listId)
    const db = await this.db()
    const values = 'ids' in by ? by.ids.filter((id) => UUID.test(id)) : by.emails.map(normalizeEmail)
    if (values.length === 0) return 0
    const match = 'ids' in by ? inArray(mailContacts.id, values) : inArray(mailContacts.email, values)
    const rows = await db
      .delete(mailContacts)
      .where(and(eq(mailContacts.listId, listId), match))
      .returning({ id: mailContacts.id })
    return rows.length
  }

  private confirmationVariables(contact: ContactRow, list: ContactListRow): Record<string, string> {
    const url = this.confirmUrl(contact.token)
    return { ...this.variablesFor(contact), confirm_url: url, doubleOptInUrl: url, list_name: list.name }
  }

  /** Sends the confirmation mail and stamps when (the link's 7 days start then). */
  private async sendConfirmation(contact: ContactRow, list: ContactListRow): Promise<ContactRow> {
    const variables = this.confirmationVariables(contact, list)
    const from = list.doiFrom ? { from: list.doiFrom } : {}
    if (list.doiTemplateId) {
      await this.deps.templates.send({
        templateId: list.doiTemplateId,
        to: contact.email,
        variables,
        source: 'double_opt_in',
        contactId: contact.id,
        ...from,
        ...(list.doiSubject ? { subject: list.doiSubject } : {}),
      })
    } else {
      const url = variables.confirm_url!
      const name = escapeHtml(list.name)
      const subject = list.doiSubject ? substitute(list.doiSubject, variables, { escape: false }).output : `Please confirm: ${list.name}`
      await this.deps.owlery.send({
        to: contact.email,
        source: 'double_opt_in',
        contactId: contact.id,
        ...from,
        subject,
        text: `Please confirm that you want to receive mail from "${list.name}":\n\n${url}\n\nIf you did not sign up, ignore this email — you will not hear from us again.`,
        html: `<p>Please confirm that you want to receive mail from <strong>${name}</strong>.</p><p><a href="${escapeHtml(url)}">Yes, subscribe me</a></p><p>If you did not sign up, ignore this email — you will not hear from us again.</p>`,
      })
    }
    const [row] = await (await this.db())
      .update(mailContacts)
      .set({ confirmationSentAt: this.now(), updatedAt: new Date() })
      .where(eq(mailContacts.id, contact.id))
      .returning()
    return row!
  }

  /** Owlery's addOrUpdateContact: a failed confirmation mail leaves the contact saved and names why. */
  private async trySendConfirmation(
    contact: ContactRow,
    list: ContactListRow,
  ): Promise<{ contact: ContactRow; result: { doiSent: boolean; doiError: string | null } }> {
    try {
      return { contact: await this.sendConfirmation(contact, list), result: { doiSent: true, doiError: null } }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[email] confirmation mail failed', { contactId: contact.id, error: message })
      return { contact, result: { doiSent: false, doiError: message } }
    }
  }

  /** Sends a pending contact its confirmation mail again (a fresh 7 days). Throws when it cannot go out. */
  async resendConfirmation(contactId: string): Promise<ContactRow> {
    const c = await this.getContact(contactId)
    if (!c) throw new AudienceError('That contact does not exist (any more).')
    if (c.status !== 'pending') throw new AudienceError(`${c.email} is not waiting to confirm.`)
    const list = await this.getList(c.listId)
    if (!list.doubleOptIn) throw new AudienceError('Double opt-in is off for this list; subscribe the contact instead.')
    return this.sendConfirmation(c, list)
  }

  /** True when the pending contact's confirmation link is older than 7 days. */
  confirmationExpired(c: Pick<ContactRow, 'status' | 'confirmationSentAt'>): boolean {
    if (c.status !== 'pending' || !c.confirmationSentAt) return false
    return this.now().getTime() - c.confirmationSentAt.getTime() > CONFIRM_LINK_TTL_MS
  }

  /** The confirm link: pending → subscribed (then the list's flows start); an expired link changes nothing. */
  async confirm(token: string): Promise<(ContactRow & { listName: string; expired: boolean }) | null> {
    const c = await this.contactByToken(token)
    if (!c) return null
    if (c.status !== 'pending') return { ...c, expired: false }
    if (this.confirmationExpired(c)) return { ...c, expired: true }
    await (await this.db())
      .update(mailContacts)
      .set({ status: 'subscribed', confirmedAt: this.now(), updatedAt: new Date() })
      .where(eq(mailContacts.id, c.id))
    const fresh = (await this.getContact(c.id))!
    await this.enrollInFlows(fresh)
    return { ...fresh, listName: c.listName, expired: false }
  }

  /** The unsubscribe link and the one-click POST. Idempotent. */
  async unsubscribe(token: string, reason: UnsubscribeReason = 'UNSUBSCRIBED'): Promise<(ContactRow & { listName: string }) | null> {
    const c = await this.contactByToken(token)
    if (!c) return null
    if (c.status !== 'unsubscribed') {
      await (await this.db())
        .update(mailContacts)
        .set({ status: 'unsubscribed', unsubscribeReason: reason, updatedAt: new Date() })
        .where(eq(mailContacts.id, c.id))
    }
    return { ...c, status: 'unsubscribed' }
  }

  /** A hard bounce or complaint unsubscribes the address from every list. */
  async unsubscribeEverywhere(email: string, reason: UnsubscribeReason): Promise<number> {
    const rows = await (await this.db())
      .update(mailContacts)
      .set({ status: 'unsubscribed', unsubscribeReason: reason, updatedAt: new Date() })
      .where(and(eq(mailContacts.email, normalizeEmail(email)), inArray(mailContacts.status, ['pending', 'subscribed'])))
      .returning({ id: mailContacts.id })
    return rows.length
  }

  // ─── flows ─────────────────────────────────────────────────────────────────

  private parseGraph(row: FlowRow): FlowGraph {
    // A flow an older release created after migration 0278 (a rollback) has steps only:
    // the same carry-over the migration did for the flows before it.
    if (row.graph === null) return chainGraph(flowSteps.parse(row.steps))
    const parsed = flowGraph.safeParse(row.graph)
    if (!parsed.success) throw new Error(`mail_flows ${row.id}: stored graph is invalid: ${parsed.error.message}`)
    return parsed.data
  }

  async listFlows(): Promise<(FlowRow & { active: number; completed: number; nodes: number })[]> {
    const db = await this.db()
    const flows = await db.select().from(mailFlows).orderBy(desc(mailFlows.updatedAt))
    const counts = await db
      .select({ flowId: mailFlowEnrollments.flowId, status: mailFlowEnrollments.status, n: count() })
      .from(mailFlowEnrollments)
      .groupBy(mailFlowEnrollments.flowId, mailFlowEnrollments.status)
    const of = (id: string, s: string) => counts.find((c) => c.flowId === id && c.status === s)?.n ?? 0
    return flows.map((f) => ({
      ...f,
      active: of(f.id, 'active'),
      completed: of(f.id, 'completed'),
      nodes: this.parseGraph(f).nodes.filter((n) => n.type === 'sendEmail' || n.type === 'wait').length,
    }))
  }

  /** The emails the active flows send. */
  async templatesInActiveFlows(): Promise<Set<string>> {
    const active = await (await this.db()).select().from(mailFlows).where(eq(mailFlows.status, 'active'))
    return new Set(active.flatMap((f) => this.parseGraph(f).nodes.flatMap((n) => (n.type === 'sendEmail' ? [n.data.templateId] : []))))
  }

  async getFlow(id: string): Promise<FlowRow & { parsedGraph: FlowGraph }> {
    if (!UUID.test(id)) throw new AudienceError('That flow does not exist (any more).')
    const [row] = await (await this.db()).select().from(mailFlows).where(eq(mailFlows.id, id)).limit(1)
    if (!row) throw new AudienceError('That flow does not exist (any more).')
    return { ...row, parsedGraph: this.parseGraph(row) }
  }

  async createFlow(input: { name: string; triggerListId: string | null }, createdBy: string): Promise<FlowRow> {
    if (!input.name.trim()) throw new AudienceError('Give the flow a name.')
    if (input.triggerListId) await this.getList(input.triggerListId)
    const [row] = await (await this.db())
      .insert(mailFlows)
      .values({ name: input.name.trim(), triggerListId: input.triggerListId, steps: [], graph: defaultFlowGraph(), createdBy })
      .returning()
    if (!row) throw new Error('mail_flows insert returned no row')
    return row
  }

  /** A graph (the canvas) or a step list (a chain), checked; the reason when it is not a flow that can run. */
  private async checkGraph(input: { graph?: unknown; steps?: unknown }): Promise<FlowGraph> {
    let graph: FlowGraph
    if (input.graph !== undefined) {
      const parsed = flowGraph.safeParse(input.graph)
      if (!parsed.success) throw new AudienceError('A step is incomplete: every wait needs an amount, every send a template.')
      graph = parsed.data
    } else {
      const parsed = flowSteps.safeParse(input.steps)
      if (!parsed.success) throw new AudienceError('A step is incomplete: every wait needs an amount, every send a template.')
      graph = chainGraph(parsed.data)
    }
    const problems = graphProblems(graph)
    if (problems.length > 0) throw new AudienceError(problems.join(' '))
    for (const n of graph.nodes) {
      if (n.type !== 'sendEmail') continue
      await this.deps.templates.getTemplate(n.data.templateId)
      if (n.data.from && this.deps.isSender && !(await this.deps.isSender(n.data.from))) {
        throw new AudienceError(`${n.data.from} is not one of the senders; choose one under Email › Senders, or the default sender.`)
      }
    }
    return graph
  }

  /**
   * Saves name, trigger and the graph (or a step list, saved as a chain). An
   * active flow keeps running with the new graph; a person at a node that is
   * gone leaves the flow with that reason in the log.
   */
  async updateFlow(id: string, patch: { name: string; triggerListId: string | null; graph?: unknown; steps?: unknown }): Promise<FlowRow> {
    if (!patch.name.trim()) throw new AudienceError('Give the flow a name.')
    if (patch.graph === undefined && patch.steps === undefined) throw new AudienceError('Send the flow’s graph (or its steps).')
    const graph = await this.checkGraph(patch)
    if (patch.triggerListId) await this.getList(patch.triggerListId)
    const [row] = await (await this.db())
      .update(mailFlows)
      .set({ name: patch.name.trim(), triggerListId: patch.triggerListId, graph, steps: chainSteps(graph) ?? [], updatedAt: new Date() })
      .where(eq(mailFlows.id, id))
      .returning()
    if (!row) throw new AudienceError('That flow does not exist (any more).')
    return row
  }

  async setFlowStatus(id: string, status: FlowStatus): Promise<FlowRow> {
    const flow = await this.getFlow(id)
    if (status === 'active') {
      if (!flow.triggerListId) throw new AudienceError('Choose the list that starts this flow first.')
      if (!flow.parsedGraph.nodes.some((n) => n.type === 'sendEmail')) throw new AudienceError('Add at least one step first: a flow needs an email to send.')
      const problems = graphProblems(flow.parsedGraph)
      if (problems.length > 0) throw new AudienceError(problems.join(' '))
    }
    const [row] = await (await this.db())
      .update(mailFlows)
      .set({ status, updatedAt: new Date() })
      .where(eq(mailFlows.id, id))
      .returning()
    // Resuming: waiting enrollments pick up again on the next background pass.
    if (status === 'active') {
      for (const e of await this.enrollments(id, 'active')) {
        await this.deps.enqueue(FLOW_STEP_JOB, { enrollmentId: e.id }, e.waitUntil ?? this.now(), `flow:${e.id}:resume:${e.currentNodeId ?? 'none'}`)
      }
    }
    return row!
  }

  async deleteFlow(id: string): Promise<void> {
    await (await this.db()).delete(mailFlows).where(eq(mailFlows.id, id))
  }

  async enrollments(flowId: string, status?: EnrollmentRow['status']): Promise<(EnrollmentRow & { email: string })[]> {
    const rows = await (await this.db())
      .select({ e: mailFlowEnrollments, email: mailContacts.email })
      .from(mailFlowEnrollments)
      .innerJoin(mailContacts, eq(mailFlowEnrollments.contactId, mailContacts.id))
      .where(status ? and(eq(mailFlowEnrollments.flowId, flowId), eq(mailFlowEnrollments.status, status)) : eq(mailFlowEnrollments.flowId, flowId))
      .orderBy(desc(mailFlowEnrollments.createdAt))
      .limit(200)
    return rows.map((r) => ({ ...r.e, email: r.email }))
  }

  async flowLog(flowId: string): Promise<FlowLogRow[]> {
    return (await this.db()).select().from(mailFlowLog).where(eq(mailFlowLog.flowId, flowId)).orderBy(desc(mailFlowLog.createdAt)).limit(200)
  }

  private async log(e: EnrollmentRow, event: FlowLogEvent, stepId: string | null, detail: Record<string, unknown> | null = null) {
    await (await this.db()).insert(mailFlowLog).values({ flowId: e.flowId, enrollmentId: e.id, stepId, event, detail })
  }

  private async setEnrollment(id: string, patch: Partial<typeof mailFlowEnrollments.$inferInsert>): Promise<EnrollmentRow> {
    const [row] = await (await this.db())
      .update(mailFlowEnrollments)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(mailFlowEnrollments.id, id))
      .returning()
    return row!
  }

  /** Moves an enrollment to a node (stepIndex follows for an older release). */
  private moveTo(e: EnrollmentRow, graph: FlowGraph, nodeId: string): Promise<EnrollmentRow> {
    return this.setEnrollment(e.id, { currentNodeId: nodeId, stepIndex: chainIndex(graph, nodeId), waitUntil: null })
  }

  /** Done: the path ended (an end node, or a step that leads nowhere). */
  private async complete(e: EnrollmentRow, graph: FlowGraph, nodeId: string | null): Promise<void> {
    e = await this.setEnrollment(e.id, { status: 'completed', waitUntil: null, stepIndex: chainIndex(graph, null) })
    await this.log(e, 'completed', nodeId)
  }

  /**
   * The node an enrollment is at. One an older release started after migration
   * 0278 (a rollback) has only its step index: the node of that step, as the
   * migration carried over the enrollments before it.
   */
  private nodeOf(e: EnrollmentRow, flow: FlowRow, graph: FlowGraph): string {
    if (e.currentNodeId !== null) return e.currentNodeId
    const steps = flowSteps.safeParse(flow.steps)
    return (steps.success ? steps.data[e.stepIndex]?.id : undefined) ?? (chainSteps(graph)?.[e.stepIndex]?.id ?? END_NODE_ID)
  }

  /** A newly subscribed contact enters every active flow its list triggers (once per flow). */
  async enrollInFlows(contact: ContactRow): Promise<number> {
    if (contact.status !== 'subscribed') return 0
    const db = await this.db()
    const flows = await db
      .select()
      .from(mailFlows)
      .where(and(eq(mailFlows.triggerListId, contact.listId), eq(mailFlows.status, 'active')))
    let n = 0
    for (const flow of flows) {
      const graph = this.parseGraph(flow)
      const first = entryNodeId(graph)
      const [e] = await db
        .insert(mailFlowEnrollments)
        .values({ id: randomUUID(), flowId: flow.id, contactId: contact.id, currentNodeId: first ?? END_NODE_ID, stepIndex: chainIndex(graph, first) })
        .onConflictDoNothing()
        .returning()
      if (!e) continue
      await this.log(e, 'entered', null, { email: contact.email })
      n += 1
      // A trigger that leads nowhere: the person is done at once (Owlery's enrollContact).
      if (first === null) await this.complete(e, graph, null)
      else await this.deps.enqueue(FLOW_STEP_JOB, { enrollmentId: e.id }, this.now(), `flow:${e.id}:start`)
    }
    return n
  }

  /**
   * Runs one enrollment as far as it can go now (job kind flow_step): sends
   * until the next wait, the end, or an exit. A send that Amazon refuses
   * throws, so the job retries the same node; a template that cannot render
   * (missing variable) exits the enrollment with the reason in the log.
   */
  async runEnrollment(enrollmentId: string): Promise<void> {
    const [found] = await (await this.db()).select().from(mailFlowEnrollments).where(eq(mailFlowEnrollments.id, enrollmentId)).limit(1)
    if (!found || found.status !== 'active') return
    let e = found
    const flow = await this.getFlow(e.flowId)
    if (flow.status !== 'active') return // paused: resumed by setFlowStatus
    const graph = flow.parsedGraph
    for (let guard = 0; guard < 200; guard++) {
      const contact = await this.getContact(e.contactId)
      if (!contact) return
      const action = nextAction(graph, { nodeId: this.nodeOf(e, flow, graph), waitUntil: e.waitUntil }, contact, this.now())
      switch (action.type) {
        case 'complete':
          await this.complete(e, graph, action.nodeId)
          return
        case 'exit':
          await this.setEnrollment(e.id, { status: 'exited' })
          await this.log(e, 'exited', action.nodeId, { reason: action.reason })
          return
        case 'start_wait':
          e = await this.setEnrollment(e.id, { waitUntil: action.until })
          await this.log(e, 'waiting', action.node.id, { until: action.until.toISOString() })
          await this.deps.enqueue(FLOW_STEP_JOB, { enrollmentId: e.id }, action.until, waitKey(e.id, action.node.id, action.until))
          return
        case 'still_waiting':
          await this.deps.enqueue(FLOW_STEP_JOB, { enrollmentId: e.id }, action.until, waitKey(e.id, e.currentNodeId ?? 'none', action.until))
          return
        case 'advance':
          if (action.to === null) {
            await this.complete(e, graph, action.from.id)
            return
          }
          e = await this.moveTo(e, graph, action.to)
          continue
        case 'send': {
          const { node } = action
          try {
            const sent = await this.deps.templates.send({
              templateId: node.data.templateId,
              to: contact.email,
              variables: this.variablesFor(contact),
              source: 'flow',
              flowId: flow.id,
              contactId: contact.id,
              headers: this.unsubscribeHeaders(contact.token),
              ...(node.data.from ? { from: node.data.from } : {}),
              ...(node.data.subject ? { subject: node.data.subject } : {}),
            })
            await this.log(e, 'email_sent', node.id, { messageId: sent.id, status: sent.status })
          } catch (err) {
            if (err instanceof TemplateRenderError) {
              await this.setEnrollment(e.id, { status: 'exited' })
              await this.log(e, 'error', node.id, { message: err.message })
              return
            }
            await this.log(e, 'error', node.id, { message: err instanceof Error ? err.message : String(err), retrying: true })
            throw err
          }
          if (action.next === null) {
            await this.complete(e, graph, node.id)
            return
          }
          e = await this.moveTo(e, graph, action.next)
          continue
        }
      }
    }
    throw new Error(`flow enrollment ${enrollmentId} did not settle within 200 steps`)
  }

  /** The job handler registered on the platform. */
  async runJob(job: JobRow): Promise<void> {
    const id = job.payload.enrollmentId
    if (typeof id !== 'string') throw new Error('flow_step job without enrollmentId')
    await this.runEnrollment(id)
  }

  /** Every platform table of this stage, children first (e2e harness reset). */
  async clearAll(): Promise<void> {
    const db = await this.db()
    await db.delete(mailFlowLog)
    await db.delete(mailFlowEnrollments)
    await db.delete(mailFlows)
    await db.delete(mailContacts)
    await db.delete(mailContactLists)
  }
}

/** A CSV header cell as the contact field it fills (structure: exact column names). */
function importColumn(header: string): string {
  const h = header.trim()
  const key = h.toLowerCase().replace(/[\s_-]+/g, '')
  if (key === 'email') return 'email'
  if (key === 'firstname') return 'firstName'
  if (key === 'lastname') return 'lastName'
  return FIELD_NAME.test(h) ? h : ''
}
