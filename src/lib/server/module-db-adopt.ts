import type postgres from 'postgres'

/**
 * Adopting a module's legacy tables (plan/phase-module-repos.md R4, plan/progress.md 2026-12-11):
 * tables a CORE migration created in the company schema before module schemas existed move into
 * the module's own schema `mod_<id>`, with their data, indexes, constraints and sequences, and the
 * module role becomes their owner. The list is core history (which core migration made which
 * table), so the core keeps it, not the module.
 *
 * Runs inside provisionModuleDb's transaction (owner connection, under the module-db lock), so
 * once per install and before the module's own migrations; it is idempotent (the state is read
 * from the catalog, there is no bookkeeping to drift).
 *
 * Per table, by what the catalog shows (public = the company schema):
 *  - public table, nothing in mod_<id>  → adopt: lock, SET SCHEMA, owner → module role, leave a
 *    compatibility VIEW public.<t> (see "rollback" below) carrying the table's old grants.
 *  - mod_<id> table + public view       → already adopted, nothing to do.
 *  - mod_<id> table, nothing in public  → adopted and the view retired (the contract step).
 *  - a table in BOTH schemas            → refused: the data would be in two places.
 *  - nothing anywhere, or anything else → refused loudly (a core that has the migration always
 *    has the table; something else changed it by hand).
 *
 * The foreign key to "user" (ON DELETE CASCADE) moves with the table and keeps working: Postgres
 * runs referential checks as the owner of the referenced table and the cascade as the owner of the
 * referencing one, so the module role needs no grant on "user". It is dropped one release later in
 * a `-- ee:contract` migration (drizzle/next-release/), once every core in the field runs the
 * member lifecycle hook (src/lib/module-host/member-lifecycle.ts) that replaces the cascade.
 *
 * Rollback: a core from before adoption reads public.<t> on the app pool. The view is a simple
 * `SELECT *` view, so it is automatically updatable (SELECT/INSERT/UPDATE/DELETE and INSERT … ON
 * CONFLICT go through to the moved table, the base table's column defaults apply), and that core's
 * own `CREATE TABLE IF NOT EXISTS` for it is a no-op (the name is taken). So a rollback keeps
 * working with the data where it is; upgrading again finds "table + view" and does nothing. The
 * views go in the contract step, which moves the downgrade floor past this release.
 */

/** Kernel module id → the company-schema tables of it that core migrations created. */
export const LEGACY_MODULE_TABLES: Readonly<Record<string, readonly string[]>> = {
  // drizzle/0234_daily_recap.sql
  recap: ['recap_member_settings', 'recap_company_settings', 'recap_deliveries'],
  // drizzle/0134_repos.sql (tokens, sources), 0161_repo_files.sql (files; 0135, 0242 add columns).
  // Parents first; their foreign keys point only at each other and move with them.
  repos: ['repo_source_tokens', 'repo_sources', 'repo_source_files'],
  // drizzle/0124_contacts.sql (contacts), 0139_contact_history.sql (contact_log_entries),
  // 0145_contact_next_up.sql (contact_next_up), 0150_contact_sharing.sql (contact_shares,
  // contact_preferences, contact_company_settings). contact_log_entries and contact_shares reference
  // contacts, so contacts moves first (a foreign key between two tables of one module moves along).
  contacts: [
    'contacts',
    'contact_log_entries',
    'contact_next_up',
    'contact_shares',
    'contact_preferences',
    'contact_company_settings',
  ],
  // drizzle/0201_trace_export.sql (+ 0204_trace_notice_seen.sql: a column of trace_share_settings)
  traces: ['trace_share_settings', 'trace_export_cursor', 'trace_batch', 'trace_value_verdict'],
  // drizzle/0121_contributions.sql (contributions, contribution_votes),
  // drizzle/0136_contribute_share.sql (contribute_outbox, contribute_share_settings). The FKs among
  // them move together; none references "user". The hub's tables (0137) are contribute-hub's.
  contribute: ['contributions', 'contribution_votes', 'contribute_outbox', 'contribute_share_settings'],
  // drizzle/0138_calendar.sql (calendar_events, calendar_attendees, calendar_preferences, calendar_company_settings),
  // 0140_calendar_proposals.sql, 0185_calendar_reminders.sql (calendar_reminders_sent),
  // 0212_calendar_booking_pages.sql (calendar_booking_pages, calendar_bookings), 0237_calendar_sync.sql
  // (calendar_connections, calendar_oauth_states, calendar_sync_outbox), 0252 (calendar_mail_invites;
  // 0154, 0255, 0262 add or change columns). Parents first; the FKs among them move along. None
  // references "user". calendar_proposals and calendar_mail_invites keep their FKs into Email's
  // mailboxes / inbox_messages (ON DELETE CASCADE) until the contract step.
  calendar: [
    'calendar_connections',
    'calendar_events',
    'calendar_attendees',
    'calendar_preferences',
    'calendar_company_settings',
    'calendar_reminders_sent',
    'calendar_proposals',
    'calendar_mail_invites',
    'calendar_booking_pages',
    'calendar_bookings',
    'calendar_oauth_states',
    'calendar_sync_outbox',
  ],
  // drizzle/0076_branding_tables.sql (guideline sets and their curation tables, assets, validations,
  // judge metrics, calibration cases), 0079_brand_extraction.sql (sessions, rounds, corpus staging),
  // 0080_brand_visual_sets.sql (+ 0081, 0105: columns), 0127_brand_guide_upload.sql (extraction guides),
  // 0153_brand_social_posts.sql (posts, media), 0254_brand_guides.sql (guides, decisions, pictures).
  // Parents first; their foreign keys point only at each other and move with them. None references
  // "user" (the *_by columns are attributions), so brand has no member hook and no FK to contract.
  // The core still reads brand_visual_sets (emails and the site wear the brand style) and brand_social_media
  // (the export's blobs), wherever the table is (active-visual-set.ts, export/company/files.ts).
  brand: [
    'brand_guideline_sets',
    'brand_voice_examples',
    'brand_lexicon',
    'brand_visual_tokens',
    'brand_glossary',
    'brand_criteria',
    'brand_assets',
    'brand_validations',
    'brand_judge_metrics',
    'brand_calibration_cases',
    'brand_extraction_sessions',
    'brand_extraction_rounds',
    'brand_extraction_guides',
    'brand_corpus_staging',
    'brand_visual_sets',
    'brand_social_posts',
    'brand_social_media',
    'brand_guides',
    'brand_guide_decisions',
    'brand_guide_pictures',
  ],
  // drizzle/0072_website_tables.sql (website_content, website_contact; 0102 deletes rows only),
  // 0085_github_connection.sql (github_connection, github_app_links), 0093_github_connected_repos.sql
  // (+ 0094 columns), 0095_website_services.sql (+ 0099, 0101, 0165 columns). No FK among them and none
  // to "user" (no member hook); website_services.mail_key_id keeps its FK to user_api_key (ON DELETE SET NULL).
  website: [
    'website_content',
    'website_contact',
    'github_connection',
    'github_app_links',
    'github_connected_repos',
    'website_services',
  ],
  // drizzle/0108_messages_core.sql (conversations, members, messages, events), 0111_messages_depth.sql
  // (reactions, attachments, Drive folders), 0205_message_mentions.sql, 0208_message_search.sql
  // (embeddings); later migrations only add columns and checks. Parents first; their foreign keys point
  // at each other and move with them, none at "user". The co-workers' tables reference messages and
  // message_conversations from the company schema; those keys follow the tables. Call tables
  // (call_*) are Calls'.
  messages: [
    'message_conversations',
    'message_conversation_members',
    'messages',
    'message_events',
    'message_reactions',
    'message_attachments',
    'message_drive_folders',
    'message_mentions',
    'message_embeddings',
  ],
  // drizzle/0122_calls.sql (call, call_participant), 0152_call_guest_invites.sql (call_guest),
  // 0157_call_transcripts.sql (call_transcript_segment), 0159_call_brain.sql (call_brain_listen,
  // call_brain_answer), 0198_messages_calls_wishes.sql (call_chat_image, call_brain_recap),
  // 0169_call_chat.sql (call_chat_message; its image_id references call_chat_image), 0271_call_recap.sql
  // (call_recap); 0213/0272 add columns. Parents first: every FK points at "call" or call_chat_image
  // and moves along. None references "user"; the GDPR rename of a removed member's name is Calls'
  // memberRemoved hook.
  calls: [
    'call',
    'call_participant',
    'call_guest',
    'call_transcript_segment',
    'call_brain_listen',
    'call_brain_answer',
    'call_brain_recap',
    'call_chat_image',
    'call_chat_message',
    'call_recap',
  ],
  // drizzle/0170_ai_coworkers.sql (coworker_run; 0172, 0173, 0174 add columns), 0173_coworker_proactive.sql
  // (coworker_rhythm, coworker_run_notice), 0176_coworker_event_reactions.sql (coworker_event_subscription,
  // coworker_event_observation), 0177_coworker_event_routes.sql (coworker_event_route). Parents first
  // (coworker_run.rhythm_id → coworker_rhythm; notices and observations → coworker_run; observations →
  // coworker_event_route); the FKs among them move along. The FKs to "user" are replaced by co-workers'
  // memberRemoved hook and dropped in the contract step; those into Messages (message_conversations,
  // messages), Memory (assigned_tasks) and decision_log stay. coworker_profile, org_position and
  // org_position_report stay core (a co-worker is a principal; the org chart seats people too).
  coworkers: [
    'coworker_rhythm',
    'coworker_run',
    'coworker_run_notice',
    'coworker_event_subscription',
    'coworker_event_route',
    'coworker_event_observation',
  ],
}

/**
 * Adopted tables the CORE still reads after the move, by kernel module id. The roles that could
 * read the old table (the app roles) keep SELECT on the moved one, plus USAGE on its schema; the
 * module still owns and writes it. Without this the core's direct read (`mod_brand.…`) fails with
 * "permission denied for schema" on the app pool, and the brand read sits in the root layout, so
 * every page answers 500.
 *  - brand_visual_sets: emails and the site wear the brand style, never the app (brand-theme/active-visual-set.ts).
 *  - brand_social_media: the company export's blobs (export/company/files.ts).
 */
export const CORE_READ_TABLES: Readonly<Record<string, readonly string[]>> = {
  brand: ['brand_visual_sets', 'brand_social_media'],
}

/** Every adopted table, by its old name → its name in the module schema (`mod_recap.recap_deliveries`). */
export function adoptedTableNames(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [id, tables] of Object.entries(LEGACY_MODULE_TABLES))
    for (const t of tables) out[t] = `mod_${id.replaceAll('-', '_')}.${t}`
  return out
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`
const TABLE_PRIVILEGES = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])

export type AdoptionOutcome = { table: string; outcome: 'adopted' | 'already' | 'retired-view' }

async function relkind(tx: postgres.TransactionSql, schema: string, table: string): Promise<string | null> {
  const [row] = await tx<{ relkind: string }[]>`
    SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = ${schema} AND c.relname = ${table}
  `
  return row?.relkind ?? null
}

/**
 * Moves the module's legacy tables into its schema `name` (see the file comment). `tx` is the
 * owner's transaction of provisionModuleDb; the schema and role exist already.
 */
export async function adoptLegacyTables(
  tx: postgres.TransactionSql,
  kernelId: string,
  name: string,
  tables: readonly string[] = LEGACY_MODULE_TABLES[kernelId] ?? [],
  coreReads: readonly string[] = CORE_READ_TABLES[kernelId] ?? [],
): Promise<AdoptionOutcome[]> {
  const out: AdoptionOutcome[] = []
  for (const t of tables) {
    const inModule = await relkind(tx, name, t)
    const inPublic = await relkind(tx, 'public', t)
    if (inModule === 'r' && inPublic === 'v') {
      out.push({ table: t, outcome: 'already' })
      continue
    }
    if (inModule === 'r' && inPublic === null) {
      out.push({ table: t, outcome: 'retired-view' })
      continue
    }
    if (inModule === 'r' && inPublic === 'r')
      throw new Error(
        `module ${kernelId}: table ${t} exists both in the company schema and in ${name}; nothing was moved — compare them and remove the stale one by hand`,
      )
    if (inModule !== null || inPublic !== 'r')
      throw new Error(
        `module ${kernelId}: cannot adopt table ${t} (company schema: ${inPublic ?? 'missing'}, ${name}: ${inModule ?? 'missing'}; expected a table in the company schema); nothing was moved`,
      )

    // The old grants (the app roles'), so the compatibility view answers exactly whom the table did.
    const grants = await tx<{ grantee: string; privilege: string }[]>`
      SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee, a.privilege_type AS privilege
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(c.relacl) a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
       WHERE n.nspname = 'public' AND c.relname = ${t} AND a.grantee <> c.relowner
    `
    const [{ me }] = await tx<{ me: string }[]>`SELECT current_user AS me`
    await tx.unsafe(`LOCK TABLE public.${ident(t)} IN ACCESS EXCLUSIVE MODE`)
    await tx.unsafe(`ALTER TABLE public.${ident(t)} SET SCHEMA ${ident(name)}`)
    await tx.unsafe(`ALTER TABLE ${ident(name)}.${ident(t)} OWNER TO ${ident(name)}`)
    // The view runs as its owner (the owner connection), which no longer owns the table.
    await tx.unsafe(`GRANT USAGE ON SCHEMA ${ident(name)} TO ${ident(me)}`)
    await tx.unsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${ident(name)}.${ident(t)} TO ${ident(me)}`)
    await tx.unsafe(`CREATE VIEW public.${ident(t)} AS SELECT * FROM ${ident(name)}.${ident(t)}`)
    await tx.unsafe(
      `COMMENT ON VIEW public.${ident(t)} IS ${literal(`compatibility view: ${t} is adopted by module ${kernelId} (${name}.${t}); kept for a rollback to an older core, dropped in the next contract release`)}`,
    )
    for (const g of grants) {
      if (!TABLE_PRIVILEGES.has(g.privilege)) continue
      const to = g.grantee === 'PUBLIC' ? 'PUBLIC' : ident(g.grantee)
      await tx.unsafe(`GRANT ${g.privilege} ON public.${ident(t)} TO ${to}`)
    }
    out.push({ table: t, outcome: 'adopted' })
  }
  await grantCoreReads(tx, name, coreReads)
  return out
}

/**
 * The core's read access to the adopted tables it still reads (CORE_READ_TABLES): whoever may
 * SELECT the compatibility view (it carries the old table's grants) may SELECT the moved table and
 * use its schema. Runs on every provision, so a box adopted before this grant existed gets it too.
 * Once the contract step drops the view, the grants made here stay on the table.
 */
async function grantCoreReads(tx: postgres.TransactionSql, name: string, coreReads: readonly string[]): Promise<void> {
  for (const t of coreReads) {
    if ((await relkind(tx, name, t)) !== 'r' || (await relkind(tx, 'public', t)) !== 'v') continue
    const readers = await tx<{ grantee: string }[]>`
      SELECT DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(c.relacl) a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
       WHERE n.nspname = 'public' AND c.relname = ${t} AND a.privilege_type = 'SELECT' AND a.grantee <> c.relowner
    `
    for (const { grantee } of readers) {
      const to = grantee === 'PUBLIC' ? 'PUBLIC' : ident(grantee)
      await tx.unsafe(`GRANT USAGE ON SCHEMA ${ident(name)} TO ${to}`)
      await tx.unsafe(`GRANT SELECT ON ${ident(name)}.${ident(t)} TO ${to}`)
    }
  }
}
