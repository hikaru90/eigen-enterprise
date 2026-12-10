import { integer, jsonb, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

/**
 * Marketing mail's design (migration 0273, Owlery's design system inside ee): the public files
 * emails link to, the sections a company saved from the builder, and the email design values on
 * top of the Brand. Company-level tables (single tenant, no RLS). Consumed only by
 * modules/email/platform/design/store.ts.
 */

/** What a mail asset is (Owlery's design asset kinds). */
export const MAIL_ASSET_KINDS = ['image', 'logo', 'font'] as const
export type MailAssetKind = (typeof MAIL_ASSET_KINDS)[number]

/**
 * A file an email links to: served without sign-in at /api/mail/assets/<id> (email clients fetch
 * images without a session). The id is a random token (unguessable, stable for the life of the
 * asset); the bytes are sealed in Drive storage's `mail-assets` area under their sha256, one row
 * per content (the same bytes uploaded again give the same asset back).
 */
export const mailAssets = pgTable(
  'mail_assets',
  {
    id: text('id').primaryKey(),
    sha256: text('sha256').notNull(),
    kind: text('kind').$type<MailAssetKind>().notNull(),
    name: text('name').notNull(),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('mail_assets_sha256_idx').on(t.sha256)],
)

/**
 * A section saved from the builder for reuse (Owlery's saveOwlComponent / design components):
 * Owl section HTML (data-owl-slot annotations, a data-owl-component root keyed by this id).
 * Emails that took it carry its id as their section key, so a change can be reapplied to them.
 */
export const mailSections = pgTable('mail_sections', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  description: text('description'),
  html: text('html').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** One proposal of email design values, inferred from a website; the admin accepts what they want. */
export type MailDesignProposal = {
  sourceUrl: string
  /** Token name → proposed value (hex colour, font stack). */
  tokens: Record<string, string>
  /** Proposed design notes (Markdown: voice, layout, buttons, logo use). */
  notes: string
  /** Assets downloaded from the site (logo, fonts): already in the asset library. */
  assetIds: string[]
  at: string
}

/**
 * The company's email design (one row, id 1): design notes the builder's AI reads, the email
 * design values set on top of the Brand (token → value; the Brand stays the base for every token
 * not set here), and the last website proposal waiting for the admin.
 */
export const mailDesign = pgTable('mail_design', {
  id: smallint('id').primaryKey(),
  notes: text('notes').notNull().default(''),
  tokens: jsonb('tokens').$type<Record<string, string>>().notNull().default({}),
  proposal: jsonb('proposal').$type<MailDesignProposal | null>(),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})
