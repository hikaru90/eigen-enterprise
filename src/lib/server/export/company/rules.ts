import type { TableRule } from './plan'

/**
 * The company export's rule for every table (plan/phase-export.md §2, §6).
 *
 * The line between company data and a member's private data is the app's own
 * (owner decision 2026-11-23, "everything the company owns, including private
 * data as metadata"): **what the app shows the owner is exported in full; what
 * the app hides from the owner is exported as metadata only** — and work is the
 * company's (owner, 2026-11-23: "what we sell is the company being able to export
 * the decisions made by an employee … exclude things marked as private, just
 * include metadata"). So contacts, Drive, private channels, shared mailboxes,
 * company-visible calendar events and assigned tasks are full; what is marked
 * private or is private by kind (DMs and their attachments, personal mailboxes,
 * private Memory, busy/private calendar events, unshared call answers, DM calls)
 * and a member's own spaces (assistant chats, reminders, settings) are metadata. Metadata is what a camera could
 * observe: whose, when, how big, with whom (by member id). Names, titles,
 * bodies, addresses and embeddings are content. Embeddings of exported rows travel with the
 * embedding model that made them (vectors.ts, owner decision 2026-12-04).
 *
 * A new table fails the export (and plan-rules.pg.spec.ts) until it is classified here.
 */

const full: TableRule = { export: 'full' }
const fullWith = (...secret: string[]): TableRule => ({ export: 'full', secret })
const excluded = (reason: string): TableRule => ({ export: 'excluded', reason })
const meta = (privateWhen: string, metaCols: string[], content: string[], secret: string[] = []): TableRule => ({
  export: 'private-as-meta',
  privateWhen,
  meta: metaCols,
  content,
  secret,
})

// --- predicates (SQL over the row `t`) ---------------------------------------

/** A Memory project every member can read (enable_rls.sql: canonical_entity company read). */
const companyProject = (a: string) =>
  `(${a}.visibility = 'company' AND ${a}.project_status IS NOT NULL AND ${a}.project_status <> 'dismissed')`
const isCompanyProject = (idExpr: string) =>
  `EXISTS (SELECT 1 FROM canonical_entity ce WHERE ce.id = ${idExpr} AND ${companyProject('ce')})`
/** A task thought on a company project (enable_rls.sql: thought_shared_read). */
const isSharedTask = (thoughtIdExpr: string) =>
  `EXISTS (SELECT 1 FROM thought th JOIN thought_entity te ON te.thought_id = th.id AND te.user_id = th.user_id ` +
  `JOIN canonical_entity ce ON ce.id = te.entity_id AND ce.user_id = th.user_id ` +
  `WHERE th.id = ${thoughtIdExpr} AND th.category = 'task' AND ${companyProject('ce')})`
/** An AI co-worker's thought: readable by every member (enable_rls.sql: thought_coworker_read, 0171). */
const isCoworkerThought = (thoughtIdExpr: string) =>
  `EXISTS (SELECT 1 FROM thought th JOIN "user" cw ON cw.id = th.user_id WHERE th.id = ${thoughtIdExpr} AND cw.kind = 'coworker')`
const inDm = (conversationIdExpr: string) =>
  `EXISTS (SELECT 1 FROM message_conversations c WHERE c.id = ${conversationIdExpr} AND c.kind = 'dm')`
const dmMessage = (messageIdExpr: string) =>
  `EXISTS (SELECT 1 FROM messages m JOIN message_conversations c ON c.id = m.conversation_id WHERE m.id = ${messageIdExpr} AND c.kind = 'dm')`
/**
 * A private Drive file: attached to a DM or sitting in a DM's attachment folder (uploaded, not yet
 * sent) — Messages hides DMs from the owner and Drive hides their folder from admins; its
 * attachments follow — or a private Memory document.
 */
export const DM_FILE = (fileIdExpr: string) =>
  `(EXISTS (SELECT 1 FROM message_attachments ma JOIN messages m ON m.id = ma.message_id ` +
  `JOIN message_conversations c ON c.id = m.conversation_id WHERE ma.file_id = ${fileIdExpr} AND c.kind = 'dm')` +
  ` OR EXISTS (SELECT 1 FROM drive_file df JOIN message_drive_folders mdf ON mdf.folder_id = df.folder_id ` +
  `JOIN message_conversations c ON c.id::text = mdf.scope WHERE df.id = ${fileIdExpr} AND c.kind = 'dm')` +
  // A private Memory document (drizzle/0191) is its owner's alone, as its text_file was.
  ` OR EXISTS (SELECT 1 FROM memory_document md WHERE md.drive_file_id = ${fileIdExpr} AND md.visibility = 'private'))`
const personalMailbox = (mailboxIdExpr: string) =>
  `EXISTS (SELECT 1 FROM mailboxes mb WHERE mb.id = ${mailboxIdExpr} AND mb.kind = 'personal')`
const personalMail = (messageIdExpr: string) =>
  `EXISTS (SELECT 1 FROM inbox_messages im JOIN mailboxes mb ON mb.id = im.mailbox_id WHERE im.id = ${messageIdExpr} AND mb.kind = 'personal')`
const personalDraft = (draftIdExpr: string) =>
  `EXISTS (SELECT 1 FROM inbox_drafts idr JOIN mailboxes mb ON mb.id = idr.mailbox_id WHERE idr.id = ${draftIdExpr} AND mb.kind = 'personal')`
const dmCall = (callIdExpr: string) => `EXISTS (SELECT 1 FROM call cl WHERE cl.id = ${callIdExpr} AND cl.context_kind = 'dm')`
const always = 'true'

const AUTHOR = ['author', 'author_label', 'author_key_id']

export const COMPANY_EXPORT_RULES: Record<string, TableRule> = {
  // --- people, sign-in, team -------------------------------------------------
  user: full,
  account: fullWith('access_token', 'refresh_token', 'id_token', 'password'),
  passkey: fullWith('public_key', 'credential_id', 'counter'),
  session: excluded('sign-in sessions; they only work on this server'),
  verification: excluded('one-time sign-in codes; they expire in minutes'),
  member_invite: fullWith('token_hash'),
  // A person's backup sign-in address (0217): the pending code's hash is a secret.
  user_backup_email: fullWith('code_hash'),
  // A person's light/dark/system choice (0221).
  user_appearance: full,
  // Removed members' kept names (0216): who did what after they left.
  former_member: full,
  member_open_join: full,
  company_join: full,
  demo_guest_access: full,
  demo_guest_ai_usage: excluded('ephemeral per-IP daily AI rate-limit counters for demo visitors'),
  claim_consumed: excluded('used one-time claim links (hashes only)'),
  member_group: full,
  member_group_member: full,
  // The org chart and the AI co-workers (0170, plan/phase-ai-coworkers.md): every member sees
  // them in the app (titles, accountabilities, reports-to, role cards, run log), so all in full.
  org_position: full,
  org_position_report: full,
  coworker_profile: full,
  coworker_run: full,
  // C6 (0173): a co-worker's rhythms (schedule, instruction, target conversation) and the
  // "Needs you" notices of its proactive runs: company-level, shown in the app, all in full.
  coworker_rhythm: full,
  coworker_run_notice: full,
  // C7 (0176): the event kinds an admin switched on for a co-worker, and the outcome of each
  // event it heard (where it happened and the decision's id — never the event's content).
  coworker_event_subscription: full,
  coworker_event_observation: full,
  // C7 routed once (0177): one row per routed event — where, who wrote it, how many co-workers it
  // could be for and were asked, the outcome. Never the event's content.
  coworker_event_route: full,
  access_grant: full,
  user_api_key: fullWith('key_hash'),
  push_subscription: excluded('device push endpoints; each device subscribes again on the new system'),
  tenant_data_key: excluded('encryption keys wrapped by this server’s master key; useless anywhere else'),
  company_data_key: excluded('encryption keys wrapped by this server’s master key; useless anywhere else'),
  user_preference: meta(
    always,
    ['user_id', 'updated_at', 'welcome_completed_at'],
    [
      'preferred_language', 'preferred_transcription_quality', 'billing_mode', 'default_billing_currency',
      'preferred_ui_locale', 'preferred_timezone', 'event_notifications_enabled', 'event_reminder_lead_minutes',
      'event_reminder_kinds', 'daily_work_minutes', 'daily_summary_enabled', 'task_emails_enabled', 'task_closure_toasts_enabled', 'call_waiting_alerts_enabled', 'new_mail_notifications_enabled', 'daily_summary_minutes_local',
      'last_daily_summary_local_date', 'preferred_timezone_offset_minutes', 'last_daily_summary_dispatch_error',
      'display_name', 'dashboard_hidden_tiles', 'share_where', 'dashboard_sections', 'ui_locale_choice',
    ],
  ),

  // --- company ---------------------------------------------------------------
  company_profile: full,
  company_ai: full,
  // The company's default language (0222) and the onboarding step the owner skipped (0214): company settings.
  company_language: full,
  company_onboarding: full,
  // Privacy mode (0282): on/off and who stays shown, a company setting.
  company_privacy: full,
  company_export: full,
  kernel_principals: fullWith('api_key_hash'),
  kernel_events: full,
  kernel_approvals: full,
  kernel_approval_mode: full,
  kernel_module_activations: full,
  // Company modules (plan/phase-upgrades-u2.md §4.6): the owner sees them on Settings → Modules.
  // The module token hash lives in kernel_principals (api_key_hash, secret).
  kernel_modules: full,
  kernel_module_versions: full,
  kernel_module_event_cursor: full,
  kernel_module_sharing: full,
  // Official modules (plan/phase-module-releases.md §9): which version of each runs, and its rollback target.
  kernel_official_modules: full,
  kernel_journeys: full,
  kernel_gateway_allowlist: full,
  kernel_gateway_sessions: excluded('live chat-gateway sessions; they reconnect'),
  // The roadmap's old table (0084): the app copies it into Memory and drops it the first time the claimed
  // company's Roadmap is opened (roadmap_ensure_project, 0120). Until then it is the only copy of the roadmap.
  extension_roadmap_items: { export: 'full', mayBeAbsent: true },
  release_notices: excluded('which platform releases this server already announced (so none is pushed twice)'),
  gitstore_watermark: full,
  'drizzle.__drizzle_migrations': full,
  // Official modules' own migrations (module_id, tag, hash), the same bookkeeping as the core's.
  'drizzle.__ee_module_migrations': full,

  // --- AI, billing -----------------------------------------------------------
  llm_provider_config: fullWith('api_key', 'api_key_encrypted', 'oauth_access_encrypted', 'oauth_refresh_encrypted'),
  llm_active_provider: full,
  activity_call_log: meta(
    always,
    ['id', 'user_id', 'provider', 'operation', 'base_cost_usd', 'markup_usd', 'total_cost_usd', 'markup_rate', 'created_at', 'group_id', 'duration_ms', 'gateway_host', 'task', 'model', 'prompt_tokens', 'completion_tokens', 'cached_tokens', 'cache_write_tokens', 'attempt', 'outcome'],
    ['context'],
  ),
  // CB2 (0175): Jev's decisions next to the current judge's and people's answers. The owner
  // reads every row in the app (decisions.log); the input is the kind's own log view, already
  // without content it chose not to keep and without secrets — so in full.
  decision_log: full,
  user_wallet: full,
  wallet_ledger_entry: full,
  payment_order: full,

  // --- Memory (private to its member unless on a company project or an AI co-worker's) ---
  thought: meta(
    `NOT ${isSharedTask('t.id')} AND NOT ${isCoworkerThought('t.id')}`,
    [
      'id', 'user_id', 'category', 'created_at', 'updated_at', 'ontology_entity_kind_id', 'salience_score',
      'access_count', 'last_accessed_at', 'enriched_at', 'enrichment_version', 'primary_community_ids',
      'entity_centrality_max', 'specificity_score', 'recency_bucket', 'bundle_rank', 'enrich_queue_status',
      'capture_source', ...AUTHOR, 'lifecycle_status', 'lifecycle_updated_at', 'lifecycle_completed_at',
      'task_kind', 'task_started_at', 'task_position', 'team_question_id',
    ],
    [
      'raw_text', 'normalized_text', 'lexical_text', 'lexical_tsv', 'metadata', 'embedding', 'cues',
      'raw_text_encrypted', 'normalized_text_encrypted', 'metadata_encrypted', 'cues_encrypted',
      'rerank_snippet', 'enrich_queue_error',
    ],
  ),
  capture_session: meta(
    always,
    ['id', 'user_id', 'status', 'category', 'revision_count', 'created_at', 'updated_at', ...AUTHOR, 'thought_id'],
    ['raw_input', 'normalized_preview', 'metadata_preview', 'raw_input_encrypted', 'normalized_preview_encrypted'],
  ),
  canonical_entity: meta(
    `NOT ${companyProject('t')}`,
    [
      'id', 'user_id', 'entity_type', 'created_at', 'updated_at', ...AUTHOR, 'project_status', 'project_source',
      'next_action_thought_id', 'project_designated_at', 'target_date', 'system_key', 'visibility', 'project_focus_rank', 'project_completed_at',
    ],
    ['canonical_key', 'label', 'embedding'],
  ),
  entity_alias: meta(`NOT ${isCompanyProject('t.canonical_entity_id')}`, ['id', 'user_id', 'canonical_entity_id', 'created_at'], ['alias_text']),
  thought_entity: full,
  thought_relation: full,
  thought_text_file: full,
  thought_memory_document: full,
  memory_document: meta(
    `t.visibility = 'private'`,
    ['drive_file_id', 'user_id', 'text_file_id', 'created_at', 'updated_at', ...AUTHOR, 'visibility'],
    ['title', 'lexical_text', 'lexical_tsv'],
  ),
  text_file: meta(
    `t.visibility = 'private'`,
    ['id', 'user_id', 'created_at', 'updated_at', ...AUTHOR, 'visibility'],
    ['title', 'body_text', 'body_text_encrypted', 'lexical_text', 'lexical_tsv'],
  ),
  temporal_event: meta(
    `NOT ${isSharedTask('t.thought_id')} AND NOT ${isCoworkerThought('t.thought_id')}`,
    [
      'id', 'user_id', 'thought_id', 'graph_node_id', 'kind', 'active_period', 'time_precision', 'timezone',
      'is_all_day', 'recurrence_rule', 'confidence', 'start_at', 'end_at', 'graph_sync_status', 'created_at',
      'updated_at', 'lifecycle_status', 'lifecycle_updated_at', 'snoozed_until', 'duration_minutes',
      'energy_level', 'priority_quadrant', 'parent_event_id', 'focus_rank', ...AUTHOR,
    ],
    ['semantic_summary', 'embedding', 'lexical_text', 'lexical_tsv', 'source_text_span', 'parse_metadata', 'context_tags', 'graph_sync_error'],
  ),
  project_task_sequence: full,
  project_milestone: meta(
    `NOT ${isCompanyProject('t.project_entity_id')}`,
    ['id', 'project_entity_id', 'user_id', 'target_date', 'rank', 'completed_at', 'linked_thought_id', 'linked_temporal_event_id', 'created_at', 'updated_at'],
    ['label'],
  ),
  ontology_entity_kind: meta(
    always,
    ['id', 'user_id', 'key', 'active', 'created_at', 'updated_at', 'kind_type', 'never_stale'],
    ['name', 'definition'],
  ),
  ontology_relation_kind: meta(
    always,
    ['id', 'user_id', 'key', 'from_ontology_entity_kind_id', 'to_ontology_entity_kind_id', 'active', 'created_at', 'updated_at'],
    ['meaning'],
  ),
  ontology_proposal: meta(
    always,
    ['id', 'user_id', 'key', 'evidence_count', 'frequency_score', 'status', 'created_at', 'updated_at'],
    ['name', 'definition'],
  ),
  user_grounding_profile: meta(
    always,
    ['user_id', 'initial_completed_at', 'last_session_at', 'session_count', 'updated_at', 'last_grounding_push_at'],
    ['narrative_summary_encrypted', 'facets', 'pending_check_in'],
  ),
  chat_session: meta(always, ['id', 'user_id', 'created_at', 'updated_at', 'mode'], ['title']),
  chat_message: meta(always, ['id', 'session_id', 'user_id', 'role', 'created_at', 'durable_answer_key'], ['content', 'metadata']),
  // What the assistant promised to check later, in a member's own chat (0219): private like the chat.
  assistant_follow_ups: meta(
    always,
    ['id', 'user_id', 'agent_id', 'session_id', 'due_at', 'status', 'fired_at', 'created_at'],
    ['check_text', 'error'],
  ),
  // What the brain noticed in a member's own thoughts (0224) and its one-tap questions about them (0225):
  // sealed with the member's key, theirs alone, like the thoughts.
  brain_pattern_digest: meta(always, ['id', 'user_id', 'day', 'created_at'], ['payload_encrypted']),
  lightning_card: meta(
    always,
    [
      'id', 'user_id', 'day', 'deck_number', 'position', 'kind', 'target_thought_id', 'target_project_entity_id',
      'status', 'hidden_until', 'answered_at', 'created_at',
    ],
    ['payload_encrypted', 'answer'],
  ),
  feedback: meta(always, ['id', 'user_id', 'created_at'], ['message']),
  reminders: meta(
    always,
    ['id', 'user_id', 'weekdays', 'time_of_day', 'time_zone', 'status', 'handled_through', 'snoozed_until', 'notified_at', 'created_via', 'created_at', 'updated_at'],
    ['title', 'note'],
  ),
  user_scheduled_task: full,
  event_reminder_schedule: full,
  agent_project_binding: full,
  agent_task_assignment: meta(
    always,
    ['id', 'user_id', 'agent_id', 'thought_id', 'status', 'assigned_at', 'started_at', 'completed_at', 'result_thought_id'],
    ['result_summary', 'last_error'],
  ),
  connected_agent: meta(
    always,
    ['id', 'user_id', 'subscribed_events', 'signing_secret_prefix', 'callback_token_prefix', 'enabled', 'last_delivery_at', 'created_at', 'updated_at', 'signature_mode'],
    ['name', 'webhook_url'],
    ['signing_secret_encrypted', 'callback_token_hash'],
  ),
  webhook_delivery: meta(
    always,
    ['id', 'user_id', 'agent_id', 'event_type', 'event_id', 'status', 'attempt_count', 'http_status', 'delivered_at', 'created_at'],
    ['payload', 'last_error'],
  ),
  durable_conversations: meta(
    always,
    ['id', 'conversation_key', 'agent_id', 'llm_user_id', 'pi_conversation_id', 'provider_session_id', 'created_at', 'updated_at', 'run_principal_id', 'run_tools', 'task'],
    ['user_title', 'ai_title'],
  ),
  // Derived from the Memory tables above (rebuilt from them), or run logs.
  // The brain's intake (0227): copies of what modules reported, rebuilt from them (brain.intake_backfill).
  brain_item: excluded('derived from the modules’ own tables (the brain’s intake copy); rebuilt by brain.intake_backfill'),
  brain_item_consumer_state: excluded('the compilers’ work queue over brain_item; rebuilt with it'),
  brain_intake_pass: excluded('the compilers’ pass log (rates, early stops); operational, rebuilt as passes run'),
  // The company graph (0228): compiled from brain_item by the graph compiler; rebuilt from it.
  brain_entity: excluded('the company graph, compiled from brain_item; rebuilt by the graph compiler'),
  brain_entity_alias: excluded('the company graph, compiled from brain_item; rebuilt by the graph compiler'),
  // Entity identifiers (0284): the domains and addresses people and modules keyed entities by — the
  // compiler does not rebuild what a person or module attached, so the company takes them along.
  brain_entity_identifier: full,
  brain_resolution_log: excluded('the company graphâs resolution log; rebuilt by the graph compiler'),
  brain_dedupe_pair: excluded('the company brain dedupe job’s pair memory; rebuilt by the dedupe job'),
  brain_content: excluded('the company graph, compiled from brain_item; rebuilt by the graph compiler'),
  brain_content_entity: excluded('the company graph, compiled from brain_item; rebuilt by the graph compiler'),
  brain_activity: excluded('the company graph, compiled from brain_item; rebuilt by the graph compiler'),
  // The company wiki (0229): compiled by the brain from company items, but its pages, revisions and
  // conventions cost model calls to rebuild and carry the history people's corrections land in, so the
  // company takes them along (plan/phase-brain-wiki.md §3.2). Only company-audience content feeds it.
  brain_wiki_page: full,
  brain_wiki_revision: full,
  brain_wiki_citation: full,
  brain_wiki_log: full,
  brain_wiki_schema: full,
  // Old page addresses (0232): links in the exported pages resolve through them, and nothing rebuilds them.
  brain_wiki_alias: full,
  brain_wiki_lint_mark: excluded('the nightly wiki lint’s own bookkeeping (which nights ran, which gaps were asked)'),
  // Derived but portable (owner decision 2026-12-04): the search vectors travel with their embedding model in
  // manifest.json → vectors, so an install with the same model reuses them (vectors.ts) instead of embedding again.
  brain_wiki_page_embedding: full,
  thought_neighbor: excluded('derived from Memory (nearest neighbours); rebuilt from thought'),
  entity_top_thoughts: excluded('derived from Memory (ranking cache)'),
  entity_resolution_log: excluded('derived from Memory (how mentions were matched)'),
  user_ontology: excluded('derived from Memory (a member’s inferred profile)'),
  graph_community: excluded('derived from Memory (graph clustering)'),
  community_member: excluded('derived from Memory (graph clustering)'),
  community_bundle: excluded('derived from Memory (graph clustering)'),
  community_summary: excluded('derived from Memory (graph clustering)'),
  graph_sync_job: excluded('background queue that keeps the Memory graph in step'),
  retrieval_quality_event: excluded('search quality telemetry'),
  heartbeat_run: excluded('background run log'),
  consolidation_run: excluded('background run log'),
  user_job_queue: excluded('background work queue (in-flight jobs)'),
  contact_next_up: excluded('derived: a member’s daily AI suggestions, made again each day'),
  eval_run: excluded('test harness data'),
  eval_entry: excluded('test harness data'),
  eval_event: excluded('test harness data'),
  eval_thought_map: excluded('test harness data'),
  eval_qa: excluded('test harness data'),

  // --- Contacts (the owner and admins see every contact) -------------------
  contacts: full,
  contact_log_entries: full,
  contact_shares: full,
  contact_preferences: full,
  contact_company_settings: full,

  // --- Drive (the owner and admins manage everything but DM attachments, a DM's) -
  drive_folder: full,
  drive_file: meta(
    DM_FILE('t.id'),
    ['id', 'folder_id', 'owner_id', 'mime', 'size', 'created_at', 'updated_at', 'trashed_at', 'archived_at', 'archived_by', 'source', 'content_date', 'content_date_kind'],
    ['name', 'sha256'],
  ),
  drive_revision: meta(DM_FILE('t.file_id'), ['id', 'file_id', 'size', 'author_id', 'created_at'], ['sha256']),
  drive_source_items: full,
  // Files whose revisions are not kept (0211): ids only.
  drive_revision_off: full,
  // "Sort loose files into folders" (0209, 0243): shown only to the member whose files they are, so the
  // folder name the AI wrote and how sure it was are content.
  drive_folder_suggestion: meta(
    always,
    ['id', 'owner_id', 'file_id', 'folder_id', 'decision_id', 'status', 'created_at', 'decided_at'],
    ['confidence'],
  ),
  drive_new_folder_suggestion: meta(
    always,
    ['id', 'owner_id', 'file_ids', 'status', 'folder_id', 'created_at', 'decided_at'],
    ['name'],
  ),
  // Where Drive keeps its bytes (0236): the bucket is a company setting, its key is a secret.
  drive_storage: fullWith('secret_sealed'),
  drive_blob_ref: excluded('derived from drive_file and drive_revision (storage used per blob); kept by triggers'),
  drive_edit_lock: excluded('live edit locks'),

  // --- Messages (DMs are their participants’) --------------------------------
  message_conversations: meta(
    `t.kind = 'dm'`,
    ['id', 'kind', 'private', 'archived', 'dm_key', 'created_by', 'created_at'],
    ['name', 'topic'],
  ),
  message_conversation_members: full,
  messages: meta(
    inDm('t.conversation_id'),
    ['id', 'conversation_id', 'author_id', 'parent_id', 'created_at', 'edited_at', 'deleted_at', 'reply_to_id'],
    // sent_by (0226): whether AI wrote the message for its author. In a DM that stays with the text.
    ['body', 'call', 'sent_by', 'voice_summary'],
  ),
  message_embeddings: excluded('derived from messages (search vectors, DMs included); message search embeds what has none'),
  message_reactions: meta(dmMessage('t.message_id'), ['message_id', 'user_id', 'created_at'], ['emoji']),
  message_attachments: meta(
    dmMessage('t.message_id'),
    ['message_id', 'file_id', 'position', 'mime', 'size', 'voice_duration_ms', 'link'],
    ['name'],
  ),
  // Channel messages only (a DM is not a mention); who a message names is company data like its channel.
  message_mentions: meta(dmMessage('t.message_id'), ['message_id', 'user_id'], []),
  message_events: full,
  message_drive_folders: full,

  // --- The interaction ledger (0283): who talked to whom and when, metadata only (no subject, body
  // or snippet), visible to every member by design (plan/phase-crm.md §7.2) — so exported in full.
  interaction: full,
  interaction_participant: full,
  // A member's own choice to keep their mailbox and calendar out; the backfill's runs (counts only).
  interaction_opt_out: full,
  interaction_backfill_run: full,
  // --- Email (personal mailboxes are their member’s) ----------------------------
  mailboxes: full,
  mailbox_addresses: full,
  // Which mailbox gets a domain's unclaimed mail (0244): company mail setup.
  mailbox_catch_alls: full,
  inbox_messages: meta(
    personalMailbox('t.mailbox_id'),
    ['id', 'mailbox_id', 'folder', 'thread_id', 'received_at', 'read_at', 'starred', 'size_bytes', 'created_at'],
    ['message_id', 'ses_message_id', 'in_reply_to', 'references', 'from', 'to', 'cc', 'bcc', 'subject', 'snippet', 'text_body', 'html_body', 'verdicts', 'raw_s3_key'],
  ),
  inbox_attachments: meta(
    personalMail('t.message_id'),
    ['id', 'message_id', 'part_index', 'size_bytes', 'blocked', 'created_at'],
    ['filename', 'content_type', 'content_id', 'checksum'],
  ),
  inbox_labels: meta(personalMailbox('t.mailbox_id'), ['id', 'mailbox_id', 'created_by', 'created_at'], ['name', 'color']),
  inbox_message_labels: full,
  // Drafts (0250): as private as the mailbox they are in.
  inbox_drafts: meta(
    personalMailbox('t.mailbox_id'),
    ['id', 'mailbox_id', 'mode', 'origin', 'version', 'sending_at', 'created_by', 'updated_by', 'created_at', 'updated_at'],
    ['parent_id', 'to', 'cc', 'bcc', 'subject', 'body'],
  ),
  // Read ahead (0251): as private as the mail it is about.
  inbox_triage: meta(
    personalMail('t.message_id'),
    ['message_id', 'created_at'],
    ['needs_action', 'needs_reply', 'summary', 'reply_state'],
  ),
  inbox_todos: meta(
    personalMail('t.message_id'),
    ['id', 'message_id', 'position', 'taken_by', 'taken_at'],
    ['text', 'task_id'],
  ),
  inbox_draft_attachments: meta(
    personalDraft('t.draft_id'),
    ['id', 'draft_id', 'position', 'size_bytes', 'created_at'],
    ['filename', 'content_type', 'bytes'],
  ),
  mail_domains: full,
  mail_senders: full,
  mail_messages: full,
  mail_message_events: full,
  mail_suppressions: full,
  mail_layouts: full,
  mail_templates: full,
  mail_assets: full,
  mail_sections: full,
  mail_design: full,
  mail_contact_lists: full,
  mail_contacts: fullWith('token'),
  mail_flows: full,
  mail_flow_enrollments: full,
  mail_flow_log: full,
  mail_api_send: excluded('old /api/mail/send idempotency replays (no longer written; mail_api_idempotency took over)'),
  mail_campaigns: full,
  mail_campaign_lists: full,
  mail_campaign_recipients: full,
  mail_webhook_endpoints: fullWith('sealed_secret'),
  mail_webhook_calls: full,
  mail_webhook_outbox: excluded('webhook events waiting to be delivered (drained every tick)'),
  mail_webhook_bus_cursor: excluded('position of the webhook bridge on the event bus'),
  mail_queue_state: excluded('the mail queue heartbeat and pause switch'),
  mail_api_idempotency: excluded('API Idempotency-Key replays (v1 and campaigns; kept 24 hours)'),
  mail_jobs: excluded('mail send queue (in-flight jobs)'),
  mail_fake_sent: excluded('the test mail transport (no real mail)'),
  mail_fake_identities: excluded('the test mail transport (no real mail)'),
  owlery_settings: fullWith('sealed_secret_access_key'),
  managed_mail_sender: full,

  // --- Calendar (an event marked busy or private is its owner’s) ---------------
  calendar_events: meta(
    `t.visibility <> 'company'`,
    [
      'id', 'owner_id', 'starts_at', 'ends_at', 'time_zone', 'all_day', 'call_id', 'visibility', 'status', 'source',
      'external_id', 'etag', 'rrule', 'exdates', 'recurrence_ends_at', 'recurrence_id', 'original_start',
      'created_by', 'created_at', 'updated_at', 'sync_connection_id', 'sync_external_id', 'sync_etag',
      'sync_remote_updated_at',
    ],
    ['title', 'notes', 'location'],
  ),
  calendar_attendees: meta(
    `EXISTS (SELECT 1 FROM calendar_events ev WHERE ev.id = t.event_id AND ev.visibility <> 'company')`, ['id', 'event_id', 'member_id', 'role', 'rsvp', 'created_at', 'updated_at'], ['email', 'name']),
  calendar_proposals: meta(
    always,
    ['id', 'member_id', 'mailbox_id', 'state', 'event_id', 'replaces_event_id', 'created_at', 'decided_at'],
    ['message_id', 'title', 'starts_at', 'ends_at', 'time_zone', 'location', 'call', 'attendees', 'organizer', 'all_day', 'rrule'],
  ),
  calendar_mail_invites: meta(
    always,
    ['id', 'member_id', 'mailbox_id', 'kind', 'proposal_id', 'changed_at', 'pushed_at'],
    ['uid', 'recurrence_id', 'sequence', 'title', 'organizer', 'starts_at', 'ends_at', 'all_day', 'rrule', 'message_id'],
  ),
  // Booking pages (0212): only their member lists them in the app, and the slug is the public link's proof.
  calendar_booking_pages: meta(
    always,
    ['id', 'owner_id', 'duration_minutes', 'time_zone', 'horizon_days', 'notice_minutes', 'active', 'created_at', 'updated_at'],
    ['slug', 'title', 'windows'],
  ),
  // A booking follows the event it made; without one (deleted) it is private.
  calendar_bookings: meta(
    `NOT EXISTS (SELECT 1 FROM calendar_events ev WHERE ev.id = t.event_id AND ev.visibility = 'company')`,
    ['id', 'page_id', 'event_id', 'starts_at', 'ends_at', 'created_at'],
    ['guest_name', 'guest_email'],
  ),
  calendar_preferences: full,
  calendar_company_settings: full,
  calendar_connections: fullWith('refresh_token_sealed', 'access_token_sealed'),
  calendar_oauth_states: excluded('OAuth connects in flight (ten minutes)'),
  oauth_grants: fullWith('refresh_token_sealed', 'access_token_sealed'),
  oauth_states: excluded('OAuth sign-ins in flight (ten minutes)'),
  // Settings → Sign-in apps (0265): the company's OAuth client per provider; its secret is sealed.
  oauth_app: fullWith('client_secret_sealed'),
  calendar_sync_outbox: excluded('calendar changes waiting to be pushed to Google / Microsoft'),

  // --- Calls (a DM call is its participants’; a brain answer is the asker’s until shared) -
  call: meta(
    `t.context_kind = 'dm'`,
    ['id', 'room_name', 'context_kind', 'context_id', 'started_by', 'state', 'started_at', 'ended_at', 'scheduled_start', 'scheduled_end', 'external_url', 'transcription_off_by'],
    ['title'],
  ),
  call_participant: full,
  call_guest: fullWith('token_hash'),
  call_transcript_segment: meta(
    dmCall('t.call_id'),
    ['seq', 'call_id', 'speaker_id', 'speaker_kind', 'started_at', 'ended_at', 'created_at'],
    ['speaker_name', 'text'],
  ),
  call_chat_message: meta(
    dmCall('t.call_id'),
    ['seq', 'call_id', 'author_id', 'author_kind', 'created_at', 'image_id'],
    ['author_name', 'body'],
  ),
  // Images pasted into a call's chat (0198): content like the chat line they belong to.
  call_chat_image: meta(dmCall('t.call_id'), ['id', 'call_id', 'uploaded_by', 'mime', 'size', 'created_at'], ['name', 'bytes']),
  // A person's own saved call summary (0198): theirs alone, like an unshared brain answer.
  call_brain_recap: meta(always, ['call_id', 'user_id', 'created_at'], ['recap']),
  // The call's shared recap (0268): company content, except a DM call's (like its transcript).
  call_recap: meta(dmCall('t.call_id'), ['call_id', 'written_by', 'created_at'], ['recap']),
  call_brain_answer: meta('t.shared_at IS NULL', ['id', 'call_id', 'asked_by', 'asked_at', 'shared_at'], ['question', 'answer']),
  call_brain_listen: full,

  // --- Tasks between two people (work, not marked private: full) ------------
  assigned_tasks: full,
  assigned_task_comments: full,
  // Task closures (0257): counts are company-wide; the title is content only where the closure is shared.
  task_closure: meta(
    'NOT t.shared',
    ['id', 'principal_id', 'closed_at', 'task_store', 'task_ref', 'project_entity_id', 'shared'],
    ['title_encrypted'],
  ),
  task_applause: full,
  // Handover pages every member reads (0184): company records, full.
  handovers: full,
  handover_entries: full,

  // --- Team questions to the company or chosen groups and people (work: full) --
  team_questions: full,
  team_question_answers: full,

  // --- Notifications, dashboard digest, reminders (0192, 0193) ----------------
  // Which inbox items a person has seen, and which Needs-you items they ticked off (0240): keys and times only.
  notification_reads: full,
  // Bell notices official modules put into a person's inbox (0288): title, detail, link.
  module_notices: full,
  dashboard_done: full,
  // Settings → Security (0253): what the owner sees there (people, key names and hosts; never a key).
  security_check: full,
  security_history: full,
  security_run: full,
  // The brain's company digest every member reads (observations, counts per person × module).
  pattern_digest: full,
  calendar_reminders_sent: full,
  // The daily recap (0234): the switch and the company time zone are settings; a member's recap is
  // their own space (written from what they may see), so its text and error are content.
  recap_member_settings: full,
  recap_company_settings: full,
  recap_deliveries: meta(
    always,
    ['id', 'member_id', 'local_day', 'time_zone', 'window_start', 'window_end', 'status', 'attempts', 'created_at', 'updated_at'],
    ['body', 'error'],
  ),

  // --- Mail reputation (0189): sending health the owner reads in the app -----
  mail_reputation_checks: full,
  mail_reputation_ledger: full,
  mail_reputation_resets: full,

  // --- Live sheet editing: op log of a Drive file follows that file's rule ----
  sheet_live_entry: meta(DM_FILE('t.file_id'), ['file_id', 'seq', 'client_id', 'op_id', 'author', 'at'], ['body']),
  sheet_live_session: full,
  sheet_live_peer: excluded('who has a sheet open right now (live presence, rebuilt on reconnect)'),

  // --- Brand, website, repos, GitHub, contribute --------------------------------
  brand_assets: full,
  brand_calibration_cases: full,
  brand_corpus_staging: full,
  brand_criteria: full,
  brand_extraction_guides: full,
  brand_extraction_rounds: full,
  brand_extraction_sessions: full,
  brand_glossary: full,
  brand_guide_decisions: full,
  brand_guide_pictures: full,
  brand_guideline_sets: full,
  brand_guides: full,
  brand_judge_metrics: full,
  brand_lexicon: full,
  brand_social_media: full,
  brand_social_posts: full,
  brand_validations: full,
  brand_visual_sets: full,
  brand_visual_tokens: full,
  brand_voice_examples: full,
  website_content: full,
  website_contact: full,
  website_services: full,
  github_connection: fullWith('sealed_credentials'),
  github_app_links: full,
  github_connected_repos: full,
  repo_source_tokens: fullWith('token_sealed'),
  repo_sources: full,
  repo_source_files: full,
  contributions: full,
  contribution_votes: full,
  contribute_outbox: full,
  contribute_share_settings: full,
  hub_contributions: full,
  hub_installs: full,
  hub_request_counts: excluded('rate-limit counters'),
  hub_seen_signatures: excluded('replay guard (seen request signatures)'),
  hub_modules: full,
  hub_module_versions: full,
  hub_module_runs: full,

  // --- Product signals (traces phone-home, 0201/0202) --------------------------
  // What this box sent and how: the owner reads every batch in Settings → Company.
  trace_batch: full,
  trace_export_cursor: full,
  trace_share_settings: full,
  trace_value_verdict: full,
  // The hub's copy of every install's usage statistics (only on the hub install).
  hub_trace_batches: full,
  hub_trace_spans: full,
  hub_trace_daily: full,

  // --- Sign-in relay (connect-hub, 0267; only on the makers' instance) ----------
  // Minutes-long sealed rows of sign-ins in flight; never company data, never exported.
  connect_hub_state: excluded('sign-in relay: sign-ins in flight (ten minutes, sealed PKCE verifier)'),
  connect_hub_handoff: excluded('sign-in relay: sealed tokens waiting for their install (two minutes, single use)'),
  connect_hub_daily: excluded('sign-in relay: daily counters'),
}

/**
 * Whole schemas that are server plumbing or derived, never company data: every
 * table in them (present or future) is left out with this reason.
 */
export const COMPANY_EXPORT_EXCLUDED_SCHEMAS: Record<string, string> = {
  eigen_graph: 'the Memory graph is derived from the Memory tables (rebuilt from them)',
  company_brain: 'the company graph is a projection of the brain’s tables (rebuilt from them)',
  ag_catalog: 'Apache AGE extension catalog',
  cron: 'pg_cron schedule and run log (server plumbing)',
  net: 'pg_net HTTP queue (server plumbing)',
}
