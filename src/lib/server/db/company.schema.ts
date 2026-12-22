import { boolean, doublePrecision, jsonb, numeric, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import type { CreditStatement } from '$lib/ai-usage/credit'
import { CROPPABLE_LOGO_TYPES, LOGO_TYPES } from '$lib/company/identity'

/**
 * The company's identity (migration 0125): one row ('company') with the name
 * set in Settings → Company and the current logo (SHA-256 of the bytes on
 * disk + its type). Company-level table (no RLS): the capability guard
 * decides who may change it (src/lib/server/auth/capabilities.ts).
 *
 * A cropped raster logo (migration 0144) also names the original it was cut
 * from and the crop (a square in the original's pixels), so it can be
 * cropped again; all five are null for an SVG or a logo from before 0144.
 */
export const companyProfile = pgTable('company_profile', {
  id: text('id').primaryKey().default('company'),
  name: text('name'),
  logoSha256: text('logo_sha256'),
  logoMime: text('logo_mime', { enum: LOGO_TYPES }),
  logoOriginalSha256: text('logo_original_sha256'),
  logoOriginalMime: text('logo_original_mime', { enum: CROPPABLE_LOGO_TYPES }),
  logoCropLeft: doublePrecision('logo_crop_left'),
  logoCropTop: doublePrecision('logo_crop_top'),
  logoCropSize: doublePrecision('logo_crop_size'),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * eigenInference and the model slots (migration 0160, plan/phase-company-brain.md §6): one row
 * ('company'). `useEigenInference` is the Settings → AI switch; the four choosable slots hold the
 * model the company chose on its own key, null = the pool's pick (`src/lib/server/llm/model-pool.ts`). The
 * embedding model is fixed per install: set once on first resolution, never through Settings.
 * Company-level table (no RLS).
 */
export const companyAi = pgTable('company_ai', {
  id: text('id').primaryKey().default('company'),
  useEigenInference: boolean('use_eigen_inference').notNull(),
  chatModel: text('chat_model'),
  sttModel: text('stt_model'),
  ttsModel: text('tts_model'),
  decisionModel: text('decision_model'),
  /** The voice of the text-to-speech model on the company's own key (migration 0302); null = none chosen. */
  ttsVoice: text('tts_voice'),
  embeddingModel: text('embedding_model'),
  /** Per-person daily AI cap in USD for role `member` (migration 0167, DC3); null = no cap. */
  memberDailyCapUsd: numeric('member_daily_cap_usd', { precision: 12, scale: 4 }),
  /** The company's eigenInference limit in EUR per UTC month, as invoiced (migration 0245); null = no limit. */
  monthlyLimitEur: numeric('monthly_limit_eur', { precision: 12, scale: 2 }),
  /**
   * The most one answer of the company brain may cost, in the AI overview's currency (EUR where
   * eigenInference is invoiced, else USD) (migration 0291, src/lib/server/agent/question-budget.ts).
   */
  replyBudget: numeric('reply_budget', { precision: 12, scale: 2 }).default('0.05').notNull(),
  /** The hosting's last AI credit statement (migration 0255, $lib/server/ai-credit); null = none yet. */
  creditStatement: jsonb('credit_statement').$type<{ statement: CreditStatement; fetchedAt: string }>(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * Assisted onboarding, company level (migration 0214): when the owner skipped
 * the website step (declined the founding interview, or the company already
 * has a website). One row ('company'); written by website.skip_founding.
 * Company-level table (no RLS).
 */
export const companyOnboarding = pgTable('company_onboarding', {
  id: text('id').primaryKey().default('company'),
  websiteSkippedAt: timestamp('website_skipped_at', { withTimezone: true }),
  websiteSkippedBy: text('website_skipped_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})
