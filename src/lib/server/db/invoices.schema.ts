import { sql } from 'drizzle-orm'
import { type AnyPgColumn, bigint, boolean, check, date, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { archiveDocuments } from './archive.schema'

/**
 * Invoices sent and received (migration 0303). Triggers: a final invoice's content never changes
 * and is never deleted, payments are append-only, numbers count up by one. Only
 * src/lib/server/invoices writes here; every write appends an `invoices` ledger event in the same
 * transaction. Actors are snapshots, no FK to user.
 */

type Actor = { id: string; kind: string; name: string }

export const invoiceSettings = pgTable(
  'invoice_settings',
  {
    id: integer('id').primaryKey().default(1),
    seller: jsonb('seller').$type<unknown>(),
    smallBusiness: boolean('small_business').notNull().default(false),
    numberPrefix: text('number_prefix').notNull().default('RE-'),
    paymentDays: integer('payment_days').notNull().default(14),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('invoice_settings_singleton', sql`${t.id} = 1`)],
)

/** Gap-free numbers of the invoices we send, per year of issue (row locked by every finalize). */
export const invoiceCounters = pgTable('invoice_counters', {
  year: integer('year').primaryKey(),
  last: integer('last').notNull(),
})

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    direction: text('direction').notNull(),
    kind: text('kind').notNull().default('invoice'),
    status: text('status').notNull().default('draft'),
    number: text('number'),
    counterparty: text('counterparty'),
    issueDate: date('issue_date'),
    dueDate: date('due_date'),
    currency: text('currency').notNull().default('EUR'),
    netCents: bigint('net_cents', { mode: 'number' }).notNull().default(0),
    taxCents: bigint('tax_cents', { mode: 'number' }).notNull().default(0),
    grossCents: bigint('gross_cents', { mode: 'number' }).notNull().default(0),
    /** OutDraft or InDraft (src/lib/invoices/types.ts). */
    content: jsonb('content').$type<unknown>().notNull(),
    /** The company as printed; set when an invoice we send is finished. */
    seller: jsonb('seller').$type<unknown>(),
    /** Clef's proposals: shown, never used as the invoice's values. */
    suggestions: jsonb('suggestions').$type<unknown>().notNull().default({}),
    suggestionsFailed: boolean('suggestions_failed').notNull().default(false),
    readFrom: text('read_from'),
    readProblems: jsonb('read_problems').$type<string[]>().notNull().default([]),
    filename: text('filename'),
    archiveDocumentId: uuid('archive_document_id').references(() => archiveDocuments.id),
    cancelsId: uuid('cancels_id').references((): AnyPgColumn => invoices.id),
    cancelledById: uuid('cancelled_by_id').references((): AnyPgColumn => invoices.id),
    cancelReason: text('cancel_reason'),
    finalizedAt: timestamp('finalized_at', { withTimezone: true }),
    finalizedBy: jsonb('finalized_by').$type<Actor>(),
    filedAt: timestamp('filed_at', { withTimezone: true }),
    filedBy: jsonb('filed_by').$type<Actor>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: jsonb('created_by').$type<Actor>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('invoices_out_number_unique')
      .on(t.number)
      .where(sql`${t.direction} = 'out'`),
    uniqueIndex('invoices_in_document_unique')
      .on(t.archiveDocumentId)
      .where(sql`${t.direction} = 'in' AND ${t.status} <> 'cancelled'`),
    uniqueIndex('invoices_cancels_unique')
      .on(t.cancelsId)
      .where(sql`${t.cancelsId} IS NOT NULL`),
    index('invoices_direction_date_idx').on(t.direction, t.issueDate),
    check('invoices_direction_check', sql`${t.direction} IN ('out', 'in')`),
    check('invoices_kind_check', sql`${t.kind} IN ('invoice', 'cancellation')`),
    check('invoices_status_check', sql`${t.status} IN ('draft', 'final', 'cancelled')`),
  ],
)

export const invoicePayments = pgTable(
  'invoice_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    paidOn: date('paid_on').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    account: text('account').notNull(),
    note: text('note'),
    reversesId: uuid('reverses_id').references((): AnyPgColumn => invoicePayments.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: jsonb('created_by').$type<Actor>().notNull(),
  },
  (t) => [
    unique('invoice_payments_reverses_unique').on(t.reversesId),
    index('invoice_payments_invoice_idx').on(t.invoiceId),
    check('invoice_payments_amount_check', sql`${t.amountCents} <> 0`),
  ],
)
