/**
 * Which tables a company import writes, and which it checks for emptiness (plan/phase-export.md X4,
 * owner 2026-12-15: "empty install — figure it out").
 *
 * Why the install must be empty: an export's rows keep their ids. Importing into an install that
 * already holds company content would collide on those ids and duplicate the company's data (two
 * copies of the same contact, the same project). So the import refuses while any company-content
 * table has a row, and names those tables.
 *
 * Not company content are the tables a fresh install fills before an admin can even start an
 * import: the new workspace's members and their sign-in, the company settings, the module registry,
 * migrations, queues and this import's own bookkeeping. Two lists:
 *
 * - SETUP_TABLES: the new install's own. Never checked, never written: the exported rows are
 *   reported as "kept this install's own" (people are assigned to members instead; secrets and
 *   provider settings are connected again on the new install).
 * - SEEDED_TABLES: filled per member or per event from the first minute (a member's default Memory
 *   kinds, their preferences, the audit log). Never checked, but imported: an exported row that
 *   meets one already there on a unique key stands for it (the existing row is kept and every
 *   reference to the exported row is pointed at it — run.ts).
 */

export const SETUP_TABLES: ReadonlySet<string> = new Set([
  // people and sign-in: exported people are assigned to members (AI co-workers' user rows are content, run.ts)
  'user',
  'account',
  'passkey',
  'session',
  'verification',
  'member_invite',
  'user_backup_email',
  'user_appearance',
  'user_api_key',
  'member_open_join',
  'company_join',
  'demo_guest_access',
  // principals: a person's is their member's; a module's is the install's (AI co-workers' are content, run.ts)
  'kernel_principals',
  // company settings and AI setup of the new install
  'company_profile',
  'company_ai',
  'company_language',
  'company_onboarding',
  'company_privacy',
  'llm_provider_config',
  'llm_active_provider',
  'oauth_app',
  'drive_storage',
  'owlery_settings',
  'managed_mail_sender',
  // modules, migrations, queues, install bookkeeping
  'kernel_approval_mode',
  'kernel_module_activations',
  'kernel_modules',
  'kernel_module_versions',
  'kernel_module_event_cursor',
  'kernel_module_sharing',
  'kernel_official_modules',
  'kernel_journeys',
  'kernel_gateway_allowlist',
  'gitstore_watermark',
  'drizzle.__drizzle_migrations',
  'drizzle.__ee_module_migrations',
  'user_job_queue',
  'trace_export_cursor',
  'trace_share_settings',
  'contribute_share_settings',
  'security_check',
  'security_history',
  'security_run',
  // the install's own exports and imports
  'company_export',
  'company_import',
])

export const SEEDED_TABLES: ReadonlySet<string> = new Set([
  // a member's default Memory kinds (ontology-db/seed-default-cognitive.ts) and settings
  'ontology_entity_kind',
  'ontology_relation_kind',
  'ontology_proposal',
  'user_preference',
  'user_scheduled_task',
  'user_wallet',
  'wallet_ledger_entry',
  'calendar_preferences',
  'contact_preferences',
  'recap_member_settings',
  'notification_reads',
  // logs written from the first sign-in on
  'kernel_events',
  'kernel_approvals',
  'activity_call_log',
  'decision_log',
  'trace_batch',
])

/**
 * Written exactly as exported, people's ids included: every ledger event is hashed over its actor and
 * payload, so a rewritten id would break the chain that proves nothing was changed. The actor's name is
 * in the event itself.
 */
export const VERBATIM_TABLES: ReadonlySet<string> = new Set(['ledger_events', 'ledger_heads'])

/** The tables whose rows make an install "not empty" (in `tables` order). Pure. */
export function contentTables(tables: readonly string[]): string[] {
  return tables.filter((t) => !SETUP_TABLES.has(t) && !SEEDED_TABLES.has(t))
}

export class InstallNotEmptyError extends Error {
  constructor(readonly tables: string[]) {
    super(
      `This install already holds company content, so an import would collide with it (same ids, duplicated data). ` +
        `Import into a fresh install. Tables with content: ${tables.join(', ')}.`,
    )
    this.name = 'InstallNotEmptyError'
  }
}
