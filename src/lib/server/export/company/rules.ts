import type { TableRule } from './plan'

/**
 * The company export's rule for every table (plan/phase-export.md §2, §6).
 *
 * Owner decision 2026-12-15 (replaces 2026-11-23 "private data as metadata"): legally everything in
 * eigenEnterprise is company property, so **everything is exported in full, except rows clearly
 * marked private** — a member's private Memory, DMs and their attachments, personal mailboxes, busy
 * or private calendar events, unshared call answers, DM calls, and a member's own spaces (assistant
 * chats, reminders, …). Those rows are **not exported at all** (no metadata row), and neither are
 * the rows that only exist through them (a link row such as thought_entity pointing at a private
 * thought). Embeddings of exported rows travel with the embedding model that made them (vectors.ts,
 * owner decision 2026-12-04); the company brain travels too, so an import into an install with the
 * same model reuses its vectors (orchestrator decision 2026-12-15, wish 29a13de3).
 *
 * A new table fails the export (and plan-rules.pg.spec.ts) until it is classified here.
 */

const full: TableRule = { export: 'full' }
const fullWith = (...secret: string[]): TableRule => ({ export: 'full', secret })
const excluded = (reason: string): TableRule => ({ export: 'excluded', reason })
/** Rows matching `privateWhen` are a member's private rows: left out entirely; every other row is full. */
const priv = (privateWhen: string, secret: string[] = []): TableRule => ({ export: 'company-only', privateWhen, secret })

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
/** A private Memory thought: not a shared project's task, not an AI co-worker's (the `thought` rule). */
const privateThought = (thoughtIdExpr: string) => `(NOT ${isSharedTask(thoughtIdExpr)} AND NOT ${isCoworkerThought(thoughtIdExpr)})`
/** A private Memory entity: anything but a company project (the `canonical_entity` rule). */
const privateEntity = (entityIdExpr: string) => `NOT ${isCompanyProject(entityIdExpr)}`
/** A brain item, content or activity only some members (or one) may read: a DM's, a personal mailbox's, private Memory's. */
const notCompanyAudience = (audienceExpr: string) => `(${audienceExpr} ->> 'kind') IS DISTINCT FROM 'company'`
const brainItemNotCompany = (itemIdExpr: string) =>
  `NOT EXISTS (SELECT 1 FROM brain_item bi WHERE bi.id = ${itemIdExpr} AND (bi.audience ->> 'kind') = 'company')`
const brainContentNotCompany = (contentIdExpr: string) =>
  `NOT EXISTS (SELECT 1 FROM brain_content bc WHERE bc.id = ${contentIdExpr} AND (bc.audience ->> 'kind') = 'company')`
const dmCall = (callIdExpr: string) => `EXISTS (SELECT 1 FROM call cl WHERE cl.id = ${callIdExpr} AND cl.context_kind = 'dm')`
const always = 'true'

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
  secret_vault: excluded('members’ kept passwords and keys, sealed with this server’s key; for their owner, the admins and who they are shared with only'),
  // Skills (0316): the company's travel; a member's own, and one only suggested so far, stay theirs.
  skill: priv(`t.audience <> 'company'`),
  // Its earlier texts (0317), by whom the skill was for then and is now.
  skill_version: priv(`t.audience <> 'company' or not exists (select 1 from skill s where s.id = t.skill_id and s.audience = 'company')`),
  company_data_key: excluded('encryption keys wrapped by this server’s master key; useless anywhere else'),
  user_preference: priv(always),

  // --- company ---------------------------------------------------------------
  company_profile: full,
  company_ai: full,
  // The company's default language (0222) and the onboarding step the owner skipped (0214): company settings.
  company_language: full,
  company_onboarding: full,
  // Privacy mode (0282): on/off and who stays shown, a company setting.
  company_privacy: full,
  company_export: full,
  // Company imports (0289): the import's own bookkeeping on the install it ran on (archive path, people map, report).
  company_import: excluded('company imports into this install: their own bookkeeping (people map, progress, report)'),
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
  // Usage signals (0306) count one server's use; operator notices (0307) come from Cloud for the operator's own server.
  member_sign_ins: excluded('sign-ins counted for this server only'),
  member_activity_days: excluded('on which days someone used this server'),
  server_error_days: excluded('how many errors this server had per day'),
  cloud_notices: excluded('notices eigenEnterprise Cloud sent to its operator; the operator server pulls them again'),
  release_notices: excluded('which platform releases this server already announced, and when a planned one installs (so none is pushed twice)'),
  upgrade_notices: excluded('which platform releases this server already ran and told the company about (so no upgrade is announced twice)'),
  gitstore_watermark: full,
  'drizzle.__drizzle_migrations': full,
  // Official modules' own migrations (module_id, tag, hash), the same bookkeeping as the core's.
  'drizzle.__ee_module_migrations': full,

  // --- AI, billing -----------------------------------------------------------
  llm_provider_config: fullWith('api_key', 'api_key_encrypted', 'oauth_access_encrypted', 'oauth_refresh_encrypted'),
  llm_active_provider: full,
  activity_call_log: priv(always),
  // CB2 (0175): Clef's decisions next to the current judge's and people's answers. The owner
  // reads every row in the app (decisions.log); the input is the kind's own log view, already
  // without content it chose not to keep and without secrets — so in full.
  decision_log: full,
  user_wallet: full,
  wallet_ledger_entry: full,
  payment_order: full,

  // --- Memory (private to its member unless on a company project or an AI co-worker's) ---
  thought: priv(privateThought('t.id')),
  capture_session: priv(always),
  canonical_entity: priv(`NOT ${companyProject('t')}`),
  entity_alias: priv(`NOT ${isCompanyProject('t.canonical_entity_id')}`),
  // Link rows exist only through what they link: left out when either end is private.
  thought_entity: priv(`${privateThought('t.thought_id')} OR ${privateEntity('t.entity_id')}`),
  thought_relation: priv(`${privateThought('t.source_thought_id')} OR ${privateThought('t.target_thought_id')}`),
  thought_text_file: priv(
    `${privateThought('t.thought_id')} OR EXISTS (SELECT 1 FROM text_file tf WHERE tf.id = t.text_file_id AND tf.visibility = 'private')`,
  ),
  thought_memory_document: priv(`${privateThought('t.thought_id')} OR ${DM_FILE('t.drive_file_id')}`),
  memory_document: priv(`t.visibility = 'private'`),
  text_file: priv(`t.visibility = 'private'`),
  temporal_event: priv(privateThought('t.thought_id')),
  project_task_sequence: priv(`${privateEntity('t.project_entity_id')} OR ${privateThought('t.thought_id')}`),
  project_milestone: priv(`NOT ${isCompanyProject('t.project_entity_id')}`),
  // A member's Memory kinds (2026-12-15): definitions, not private content, and company thoughts point at them.
  ontology_entity_kind: full,
  ontology_relation_kind: full,
  ontology_proposal: full,
  user_grounding_profile: priv(always),
  chat_session: priv(always),
  chat_message: priv(always),
  // What the assistant promised to check later, in a member's own chat (0219): private like the chat.
  assistant_follow_ups: priv(always),
  // What the brain noticed in a member's own thoughts (0224) and its one-tap questions about them (0225):
  // sealed with the member's key, theirs alone, like the thoughts.
  brain_pattern_digest: priv(always),
  lightning_card: priv(always),
  feedback: priv(always),
  reminders: priv(always),
  user_scheduled_task: full,
  event_reminder_schedule: priv(`EXISTS (SELECT 1 FROM temporal_event te WHERE te.id = t.temporal_event_id AND ${privateThought('te.thought_id')})`),
  agent_project_binding: priv(privateEntity('t.project_entity_id')),
  agent_task_assignment: priv(always),
  connected_agent: priv(always, ['signing_secret_encrypted', 'callback_token_hash']),
  webhook_delivery: priv(always),
  durable_conversations: priv(always),
  // The company brain (0227, 0228) travels with the export (orchestrator decision 2026-12-15, wish
  // 29a13de3 "port data ingested into the company brain so it does not have to be reindexed"): items,
  // each compiler's state over them (so the new install does not compile everything again), the
  // company graph and its content with their vectors. Only company-audience rows: an item a member or
  // some members alone may read (private Memory, a DM, a personal mailbox) is theirs and left out,
  // with everything compiled from it.
  brain_item: priv(notCompanyAudience('t.audience')),
  brain_item_consumer_state: priv(brainItemNotCompany('t.item_id')),
  brain_intake_pass: excluded('the compilers’ pass log (rates, early stops); operational, rebuilt as passes run'),
  brain_entity: full,
  brain_entity_alias: full,
  // Entity identifiers (0284): the domains and addresses people and modules keyed entities by — the
  // compiler does not rebuild what a person or module attached, so the company takes them along.
  brain_entity_identifier: full,
  brain_resolution_log: excluded('the company graph’s resolution log; rebuilt by the graph compiler'),
  brain_dedupe_pair: excluded('the company brain dedupe job’s pair memory; rebuilt by the dedupe job'),
  brain_content: priv(notCompanyAudience('t.audience')),
  brain_content_entity: priv(brainContentNotCompany('t.content_id')),
  brain_activity: priv(`t.content_id IS NOT NULL AND ${brainContentNotCompany('t.content_id')}`),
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
  tool_vector: excluded('the tool search’s vectors, derived from the tools’ descriptions; made again on the next search'),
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
  drive_file: priv(DM_FILE('t.id')),
  drive_revision: priv(DM_FILE('t.file_id')),
  drive_source_items: full,
  // Files whose revisions are not kept (0211): ids only.
  drive_revision_off: full,
  // "Sort loose files into folders" (0209, 0243): shown only to the member whose files they are, so the
  // folder name the AI wrote and how sure it was are content.
  drive_folder_suggestion: priv(always),
  drive_new_folder_suggestion: priv(always),
  // Where Drive keeps its bytes (0236): the bucket is a company setting, its key is a secret.
  drive_storage: fullWith('secret_sealed'),
  drive_blob_ref: excluded('derived from drive_file and drive_revision (storage used per blob); kept by triggers'),
  drive_edit_lock: excluded('live edit locks'),

  // --- Messages (DMs are their participants’) --------------------------------
  message_conversations: priv(`t.kind = 'dm'`),
  message_conversation_members: full,
  messages: priv(inDm('t.conversation_id')),
  // Message search vectors (0207) travel with their model (wish 29a13de3); a DM's are its participants'.
  message_embeddings: priv(dmMessage('t.message_id')),
  message_reactions: priv(dmMessage('t.message_id')),
  message_attachments: priv(dmMessage('t.message_id')),
  // Channel messages only (a DM is not a mention); who a message names is company data like its channel.
  message_mentions: priv(dmMessage('t.message_id')),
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
  // Who a mailbox's reader said is no spam (0308): as private as the mailbox.
  mailbox_trusted_senders: priv(personalMailbox('t.mailbox_id')),
  inbox_messages: priv(personalMailbox('t.mailbox_id')),
  inbox_attachments: priv(personalMail('t.message_id')),
  inbox_labels: priv(personalMailbox('t.mailbox_id')),
  inbox_message_labels: full,
  // A person's signature (0309): as private as the mailbox it is for.
  mailbox_signatures: priv(personalMailbox('t.mailbox_id')),
  // Drafts (0250): as private as the mailbox they are in.
  inbox_drafts: priv(personalMailbox('t.mailbox_id')),
  // Read ahead (0251): as private as the mail it is about.
  inbox_triage: priv(personalMail('t.message_id')),
  inbox_todos: priv(personalMail('t.message_id')),
  inbox_draft_attachments: priv(personalDraft('t.draft_id')),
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
  calendar_events: priv(`t.visibility <> 'company'`),
  calendar_attendees: priv(`EXISTS (SELECT 1 FROM calendar_events ev WHERE ev.id = t.event_id AND ev.visibility <> 'company')`),
  calendar_proposals: priv(always),
  calendar_mail_invites: priv(always),
  // Booking pages (0212): a member's public booking link, work like their company events (2026-12-15: full).
  calendar_booking_pages: full,
  // A booking follows the event it made; without one (deleted) it is private.
  calendar_bookings: priv(`NOT EXISTS (SELECT 1 FROM calendar_events ev WHERE ev.id = t.event_id AND ev.visibility = 'company')`),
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
  call: priv(`t.context_kind = 'dm'`),
  call_participant: full,
  call_guest: fullWith('token_hash'),
  call_transcript_segment: priv(dmCall('t.call_id')),
  call_chat_message: priv(dmCall('t.call_id')),
  // Images pasted into a call's chat (0198): content like the chat line they belong to.
  call_chat_image: priv(dmCall('t.call_id')),
  // A person's own saved call summary (0198): theirs alone, like an unshared brain answer.
  call_brain_recap: priv(always),
  // The call's shared recap (0268): company content, except a DM call's (like its transcript).
  call_recap: priv(dmCall('t.call_id')),
  call_brain_answer: priv('t.shared_at IS NULL'),
  call_brain_listen: full,

  // --- Tasks between two people (work, not marked private: full) ------------
  assigned_tasks: full,
  assigned_task_comments: full,
  // Task closures (0257): counts are company-wide; the title is content only where the closure is shared.
  task_closure: priv('NOT t.shared'),
  task_applause: full,
  // Handover pages (0184; the feature is gone, its rows stay): company records, full.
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
  recap_deliveries: priv(always),

  // --- Business ledger (0299, 0300): the hash-chained events, the archived documents (their
  // bytes travel as files/blobs/archive/, files.ts). Kept by law, the company's in full.
  ledger_events: full,
  ledger_heads: full,
  archive_blobs: full,
  archive_counters: full,
  archive_documents: full,
  archive_metadata_versions: full,
  archive_renditions: full,
  archive_links: full,
  archive_holds: full,
  archive_settings: full,

  // --- Mail reputation (0189): sending health the owner reads in the app -----
  mail_reputation_checks: full,
  mail_reputation_ledger: full,
  mail_reputation_resets: full,

  // --- Live sheet editing: op log of a Drive file follows that file's rule ----
  sheet_live_entry: priv(DM_FILE('t.file_id')),
  sheet_live_session: full,
  sheet_live_peer: excluded('who has a sheet open right now (live presence, rebuilt on reconnect)'),

  // --- Brand, website, repos, GitHub, contribute --------------------------------
  brand_assets: full,
  brand_calibration_cases: full,
  brand_corpus_staging: full,
  brand_criteria: full,
  brand_design_assets: full,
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
  brand_personas: full,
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

  // --- Traces (0201/0202) ------------------------------------------------------
  // What this box sent until sharing was removed (2026-12-16); nothing is sent any more.
  trace_batch: full,
  trace_export_cursor: full,
  trace_share_settings: full,
  trace_value_verdict: full,
  // The former trace hub's tables: emptied by 0301, kept until a contract migration drops them.
  hub_trace_batches: full,
  hub_trace_spans: full,
  hub_trace_daily: full,

  // --- Sign-in relay (connect-hub, 0267; it runs on Cloud now) ----------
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
  // Apache AGE label tables: their graph ids are this database's own; a row copy can't move them.
  company_brain: 'the company graph’s AGE projection of brain_entity / brain_activity (graph ids are this database’s own; rebuilt from those tables)',
  ag_catalog: 'Apache AGE extension catalog',
  cron: 'pg_cron schedule and run log (server plumbing)',
  net: 'pg_net HTTP queue (server plumbing)',
}
