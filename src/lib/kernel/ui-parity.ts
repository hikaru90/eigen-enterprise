/**
 * Registry-first (plan/phase-company-brain.md §1, CB4; AGENTS.md "No UI-only
 * actions"): everything clickable is a kernel registry action first, so the
 * `ee` CLI, MCP and the agent get it too; the UI is a client of the registry.
 *
 * This is the one declared map of every mutating entry point of the app — each
 * form action in a `+page.server.ts` and each POST / PUT / PATCH / DELETE /
 * fallback in a `+server.ts` (src/lib/kernel/route-scan.ts lists them) — to
 * exactly one of:
 *
 *   - `tool`      the route is a UI client of that registry action (same effect);
 *   - `humanOnly` it must stay a person's own act (sign-in, secrets, consent, …);
 *   - `transport` the route IS a transport, not an action: MCP, chat, provider
 *                 webhooks, cron triggers, speech, push and heartbeat plumbing;
 *   - `noEffect`  it changes no company state: a read or preview behind POST,
 *                 an AI draft for a form, or the person's own view state;
 *   - `debt`      a UI-only action today; it must gain a registry tool (stage 3,
 *                 CB8–CB13, one module each).
 *
 * src/lib/kernel/ui-parity.spec.ts fails on an unmapped entry point, on a key
 * whose route is gone, on a tool the registry does not have, and when the debt
 * count differs from DEBT_CEILING: debt can only shrink, and whoever clears
 * debt lowers the ceiling in the same commit. src/lib/kernel/parity-debt.md is generated
 * from this map by that spec (`npx vitest run src/lib/kernel/ui-parity.spec.ts -u`).
 *
 * Keys: `<route id> <METHOD>` or `<route id> ?/<action>` (`?/default` for a
 * default action), the route id with its (groups), as the scanner prints them.
 */

/** The modules debt is owed by (the stage-3 lanes); the spec checks each is a registered module. */
export type DebtModule =
  | 'assistant'
  | 'brand'
  | 'calendar'
  | 'calls'
  | 'contacts'
  | 'contribute'
  | 'drive'
  | 'email'
  | 'kernel'
  | 'members'
  | 'memory'
  | 'messages'
  | 'repos'
  | 'website'

export type UiParity =
  | { debt: DebtModule; note: string }
  | { humanOnly: string }
  | { noEffect: string }
  | { tool: string }
  | { transport: string }

/** The number of `debt` entries. Lower it when you clear debt; the spec fails if it is not exact. */
export const DEBT_CEILING = 0

const tool = (name: string): UiParity => ({ tool: name })
const human = (reason: string): UiParity => ({ humanOnly: reason })
const transport = (reason: string): UiParity => ({ transport: reason })
const noEffect = (reason: string): UiParity => ({ noEffect: reason })
// No `debt(...)` helper any more (debt is 0, owner 2026-11-23: a UI-only action is a bug).
// A new entry maps to a tool; `{ debt, note }` written out by hand fails the ceiling spec.

// ─── humanOnly: the short list, each with its reason ────────────────────────
const SIGN_IN = 'Sign-in, sign-up and account identity: a person proves who they are.'
const PROVIDER_SECRET =
  'Provider credentials or OAuth: a person types, pastes or exchanges a secret.'
const API_KEYS = 'API keys: credentials are minted and revoked by a person, never by the agent.'
const GITHUB_TOKEN = 'A GitHub token: a credential a person pastes.'
const INTEGRATION =
  'An external integration (webhook endpoint or connected agent) with its own signing secret or callback token.'
const BACKUP_STORAGE = 'Backup storage credentials (S3 bucket keys), typed and tested by the owner.'
const ENCRYPTION =
  'The connection code and the recovery code of the server’s encrypted volume: secrets that must not pass through a model. The CLI has `ee volume`.'
const RESTORE = 'Replaces the whole company’s data (the running app included) with a snapshot.'
const WIPE =
  'An irreversible wipe of everything a person put in Memory, behind a typed confirmation.'
const MONEY = 'Spends money: buys a domain at a price the owner accepted, with registrant data.'
const AI_CREDIT = 'Spends money: buys AI credit for an amount the owner chose. An agent must never do it.'
const CONSENT_HUB =
  'Consent to send company data outside the company (the central Contribute board).'
const APPROVAL_MODE = 'The approval mode is the agent’s own leash: the agent must never loosen it.'
const CALL_PRESENCE = 'A person’s own presence in a live call: their device’s media session.'
const CALL_CONSENT = 'Consent to transcribe one’s own voice in a call.'
const CALL_GUEST =
  'A call guest without an account (token link): there is no principal the registry could act as.'

// ─── transport ──────────────────────────────────────────────────────────────
const MCP = 'The MCP endpoint: the registry’s own transport.'
const CHAT = 'The agent channel itself (chat with the assistant / the Company Brain).'
const WEBHOOK = 'A provider webhook (signature-verified), not a person’s action.'
const CRON = 'An operator/cron trigger behind the admin key, not a UI action.'
const E2E = 'Dev/e2e harness only (refused outside the harness).'
const PUBLIC = 'A public visitor or mail recipient (no account): a link or form outside the app.'
const API_KEY_ENDPOINT = 'An API-key endpoint for deployed apps and external callers (no session).'
const AGENT_CALLBACK = 'A connected external agent reporting back with its callback token.'
const SPEECH =
  'Speech plumbing: audio to text or text to audio; it returns media and changes nothing.'
const PUSH = 'Push-notification plumbing for this device.'
const HEARTBEAT = 'A realtime heartbeat from an open tab (presence, what is on screen).'
const EDIT_LOCK = 'The browser editor’s session lock (acquire, heartbeat, release), not an action.'
const SHEET_PRESENCE =
  'A co-edited workbook tab’s presence (its sheet and selection, shown to the others), heartbeat plumbing like the edit lock.'
const CLIENT_LOG = 'Client error logging into the server log.'

// ─── noEffect ───────────────────────────────────────────────────────────────
const VIEW_STATE = 'The person’s own view state (what their screen shows); no company effect.'
const MEMBER_FIRST_RUN =
  'The person’s own first run: their welcome stamp, and the brain’s fixed greeting as the first turn of their own chat; no company effect.'
const PREVIEW = 'A preview: renders or checks a draft; nothing is saved or sent.'
const AI_DRAFT =
  'An AI reading or suggestion for the page; nothing is saved (the agent reasons on its own).'

export const UI_PARITY: Record<string, UiParity> = {
  // ─── Calendar's proposal card on a mail in Email › Inbox (the calendar.mail-proposal embed) ───
  '/(nucleus)/_embed/calendar/mail-proposal ?/acceptProposal': tool('calendar.accept_proposal'),
  '/(nucleus)/_embed/calendar/mail-proposal ?/dismissProposal': tool('calendar.dismiss_proposal'),
  // ─── Drive › GitHub (repos) ───────────────────────────────────────────────
  '/(nucleus)/drive/github ?/addToken': human(GITHUB_TOKEN),
  '/(nucleus)/drive/github ?/removeToken': human(GITHUB_TOKEN),
  '/(nucleus)/drive/github ?/replaceToken': human(GITHUB_TOKEN),
  '/(nucleus)/drive/github ?/setCopyMode': tool('repos.set_copy_mode'),
  '/(nucleus)/drive/github ?/setRepo': tool('repos.set_repo'),
  '/(nucleus)/drive/github ?/syncNow': tool('repos.sync_now'),

  // ─── Calendar ─────────────────────────────────────────────────────────────
  // Support (ee-mod-support, plan/phase-support.md): the desk and its settings call the module's tools.
  '/(nucleus)/m/support ?/takeOver': tool('support.take_over'),
  '/(nucleus)/m/support ?/reply': tool('support.reply'),
  '/(nucleus)/m/support ?/replyByEmail': tool('support.reply_by_email'),
  '/(nucleus)/m/support ?/handBack': tool('support.hand_back'),
  '/(nucleus)/m/support ?/close': tool('support.close'),
  '/(nucleus)/m/support ?/fileAnswer': tool('support.file_answer'),
  '/(nucleus)/m/support/settings ?/folders': tool('support.drive_folders'),
  '/(nucleus)/m/support/settings ?/duty': tool('support.duty_set'),
  '/(nucleus)/m/support/settings ?/overrideAdd': tool('support.duty_override'),
  '/(nucleus)/m/support/settings ?/overrideRemove': tool('support.duty_override'),
  '/(nucleus)/m/support/settings ?/rules': tool('support.rules_set'),
  '/(nucleus)/m/support/settings ?/siteCreate': tool('support.site_create'),
  '/(nucleus)/m/support/settings ?/siteUpdate': tool('support.site_update'),
  '/(nucleus)/m/support/settings ?/style': tool('support.style_set'),
  '/(nucleus)/m/support/settings ?/knowledge': tool('support.knowledge_sources_set'),
  '/(nucleus)/m/search-console/settings ?/connect': tool('search_console.connect'),
  '/(nucleus)/m/search-console/settings ?/add': tool('search_console.add_property'),
  '/(nucleus)/m/search-console/settings ?/sync': tool('search_console.sync_now'),
  '/(nucleus)/m/search-console/settings ?/disconnect': tool('search_console.disconnect'),
  '/(nucleus)/m/search-console/settings ?/bingConnect': tool('search_console.bing_connect'),
  '/(nucleus)/m/search-console/settings ?/bingDisconnect': tool('search_console.bing_disconnect'),
  '/(nucleus)/m/search-console/site ?/crawl': tool('search_console.crawl_site'),
  '/(nucleus)/m/search-console/site ?/suggest': tool('search_console.suggest_subpages'),
  '/(nucleus)/m/search-console ?/plan': tool('search_console.plan_start'),
  '/(nucleus)/m/search-console/plans/[id] ?/apply': tool('search_console.plan_apply'),
  '/(nucleus)/m/search-console/plans/[id] ?/undo': tool('search_console.plan_undo'),
  // SEO 0.6 (DataForSEO, the Keywords tab).
  '/(nucleus)/m/search-console/keywords ?/research': tool('search_console.keyword_research'),
  '/(nucleus)/m/search-console/keywords ?/decide': tool('search_console.keywords_decide'),
  '/(nucleus)/m/search-console/keywords ?/add': tool('search_console.keywords_add'),
  '/(nucleus)/m/search-console/keywords ?/plan': tool('search_console.plan_start'),
  '/(nucleus)/m/search-console/keywords ?/geo': tool('search_console.geo_questions_set'),
  '/(nucleus)/m/search-console/settings ?/dfsConnect': tool('search_console.dataforseo_connect'),
  '/(nucleus)/m/search-console/settings ?/dfsDisconnect': tool('search_console.dataforseo_disconnect'),
  '/(nucleus)/m/search-console/settings ?/dfsSettings': tool('search_console.dataforseo_settings_set'),
  '/(nucleus)/m/search-console/settings ?/dfsUseManaged': tool('search_console.dataforseo_use_managed'),
  // CRM (ee-mod-crm 0.1.0): every page action is one crm.* tool.
  '/(nucleus)/m/crm ?/query': tool('crm.records_query'),
  '/(nucleus)/m/crm ?/searchRecords': tool('crm.records_search'),
  '/(nucleus)/m/crm ?/recordCreate': tool('crm.record_create'),
  '/(nucleus)/m/crm ?/recordUpdate': tool('crm.record_update'),
  '/(nucleus)/m/crm ?/entryUpdate': tool('crm.list_entry_update'),
  '/(nucleus)/m/crm ?/recordDelete': tool('crm.record_delete'),
  '/(nucleus)/m/crm ?/entryAdd': tool('crm.list_entry_add'),
  '/(nucleus)/m/crm ?/entryRemove': tool('crm.list_entry_remove'),
  '/(nucleus)/m/crm ?/viewCreate': tool('crm.view_create'),
  '/(nucleus)/m/crm ?/viewUpdate': tool('crm.view_update'),
  '/(nucleus)/m/crm ?/listCreate': tool('crm.list_create'),
  '/(nucleus)/m/crm ?/importCsv': tool('crm.import_csv'),
  '/(nucleus)/m/crm ?/exportCsv': tool('crm.export_csv'),
  '/(nucleus)/m/crm/[object]/[recordId] ?/recordUpdate': tool('crm.record_update'),
  '/(nucleus)/m/crm/[object]/[recordId] ?/recordDelete': tool('crm.record_delete'),
  '/(nucleus)/m/crm/[object]/[recordId] ?/entryAdd': tool('crm.list_entry_add'),
  '/(nucleus)/m/crm/[object]/[recordId] ?/searchRecords': tool('crm.records_search'),
  '/(nucleus)/m/crm/[object]/[recordId] ?/noteAdd': tool('crm.note_add'),
  '/(nucleus)/m/crm/[object]/[recordId] ?/noteEdit': tool('crm.note_edit'),
  '/(nucleus)/m/crm/[object]/[recordId] ?/noteDelete': tool('crm.note_delete'),
  '/(nucleus)/m/crm/attributes ?/attributeCreate': tool('crm.attribute_create'),
  '/(nucleus)/m/crm/attributes ?/attributeUpdate': tool('crm.attribute_update'),
  '/(nucleus)/m/crm/attributes ?/attributeArchive': tool('crm.attribute_archive'),
  // CRM 0.2.0 (C5): Import & sync — sources switched by admins, one pass on demand.
  '/(nucleus)/m/crm/sync ?/syncSet': tool('crm.sync_set'),
  '/(nucleus)/m/crm/sync ?/syncRunNow': tool('crm.sync_run_now'),
  '/(nucleus)/m/calendar ?/acceptProposal': tool('calendar.accept_proposal'),
  '/(nucleus)/m/calendar ?/respond': tool('calendar.respond'),
  '/(nucleus)/m/calendar ?/callNotes': tool('calendar.call_notes'),
  // The event dialog's guest field: contacts and people mailed with, as you type (owner 2026-12-19).
  '/(nucleus)/m/calendar ?/people': tool('email.recipient_suggest'),
  '/(nucleus)/m/calendar/booking ?/createBookingPage': tool('calendar.create_booking_page'),
  '/(nucleus)/m/calendar/booking ?/updateBookingPage': tool('calendar.update_booking_page'),
  '/(nucleus)/m/calendar/booking ?/setBookingActive': tool('calendar.update_booking_page'),
  '/(nucleus)/m/calendar ?/connectCalendar': tool('calendar.connect_start'),
  '/(nucleus)/m/calendar ?/delete': tool('calendar.delete_event'),
  '/(nucleus)/m/calendar ?/disconnectCalendar': tool('calendar.disconnect'),
  '/(nucleus)/m/calendar ?/syncCalendar': tool('calendar.sync_now'),
  '/(nucleus)/m/calendar ?/dismissProposal': tool('calendar.dismiss_proposal'),
  '/(nucleus)/m/calendar ?/parse': tool('calendar.event_parse'),
  '/(nucleus)/m/calendar ?/preferences': tool('calendar.set_default_visibility'),
  '/(nucleus)/m/calendar ?/reminder': tool('calendar.set_reminder'),
  '/(nucleus)/m/calendar ?/save': tool('calendar.update_event'),
  '/(nucleus)/m/calendar ?/weekNumbers': noEffect(VIEW_STATE),
  '/(nucleus)/m/calendar ?/showColleagues': tool('calendar.set_show_colleagues'),
  '/(nucleus)/m/calendar ?/weekView': tool('calendar.set_week_view'),
  '/(nucleus)/m/calendar ?/workDays': tool('calendar.set_work_days'),

  // ─── Email ────────────────────────────────────────────────────────────────
  '/(nucleus)/m/email/domains/[id] ?/delete': tool('email.domain_delete'),
  '/(nucleus)/m/email/domains/[id] ?/receiving': tool('email.domain_set_receiving'),
  '/(nucleus)/m/email/domains/[id] ?/recheck': tool('email.domain_recheck'),
  '/(nucleus)/m/email/domains/[id] ?/tracking': tool('email.domain_set_tracking'),
  '/(nucleus)/m/email/inbox ?/bulk': tool('email.mail_update_many'),
  '/(nucleus)/m/email/inbox ?/createLabel': tool('email.label_create'),
  '/(nucleus)/m/email/inbox ?/createMine': tool('email.mailbox_create_mine'),
  '/(nucleus)/m/email/inbox ?/deleteDraft': tool('email.draft_delete'),
  '/(nucleus)/m/email/inbox ?/deleteForever': tool('email.mail_delete_forever'),
  '/(nucleus)/m/email/inbox ?/dismissSuggestion': tool('email.reply_suggestion_dismiss'),
  '/(nucleus)/m/email/inbox ?/deleteLabel': tool('email.label_delete'),
  '/(nucleus)/m/email/inbox ?/label': tool('email.mail_label'),
  '/(nucleus)/m/email/inbox ?/move': tool('email.mail_move'),
  '/(nucleus)/m/email/inbox ?/read': tool('email.mail_mark_read'),
  // Creates on the first save (email.draft_create), updates after it.
  '/(nucleus)/m/email/inbox ?/saveDraft': tool('email.draft_update'),
  '/(nucleus)/m/email/inbox ?/saveSignature': tool('email.signature_set'),
  // With a saved draft open this is email.draft_send.
  '/(nucleus)/m/email/inbox ?/send': tool('email.mail_send'),
  '/(nucleus)/m/email/inbox ?/star': tool('email.mail_star'),
  '/(nucleus)/m/email/inbox ?/todoTask': tool('email.mail_todo_to_task'),
  '/(nucleus)/m/email/inbox ?/unread': tool('email.mail_mark_read'),
  '/(nucleus)/m/email/inbox ?/unstar': tool('email.mail_star'),
  '/(nucleus)/m/email/inbox ?/useSuggestion': tool('email.reply_suggestion_use'),
  '/(nucleus)/m/email/layouts ?/create': tool('email.layout_create'),
  '/(nucleus)/m/email/layouts/[id] ?/delete': tool('email.layout_delete'),
  '/(nucleus)/m/email/layouts/[id] ?/save': tool('email.layout_update'),
  '/(nucleus)/m/email/logs ?/queuePause': tool('email.queue_pause'),
  '/(nucleus)/m/email/logs ?/queueResume': tool('email.queue_resume'),
  '/(nucleus)/m/email/logs ?/queueRetry': tool('email.queue_retry_failed'),
  '/(nucleus)/m/email/logs/[id] ?/cancel': tool('email.log_cancel'),
  '/(nucleus)/m/email/mailboxes ?/ai': tool('email.mailbox_set_ai'),
  '/(nucleus)/m/email/mailboxes ?/alias': tool('email.mailbox_alias_add'),
  '/(nucleus)/m/email/mailboxes ?/assign': tool('email.mailbox_assign'),
  '/(nucleus)/m/email/mailboxes ?/catchAll': tool('email.domain_set_catch_all'),
  '/(nucleus)/m/email/mailboxes ?/deleteMailbox': tool('email.mailbox_delete'),
  '/(nucleus)/m/email/mailboxes ?/disable': tool('email.mailbox_set_disabled'),
  '/(nucleus)/m/email/mailboxes ?/enable': tool('email.mailbox_set_disabled'),
  '/(nucleus)/m/email/mailboxes ?/removeAlias': tool('email.mailbox_alias_remove'),
  '/(nucleus)/m/email/mailboxes ?/setAddress': tool('email.mailbox_set_address'),
  '/(nucleus)/m/email/mailboxes ?/setOwner': tool('email.mailbox_set_owner'),
  '/(nucleus)/m/email/mailboxes ?/shared': tool('email.mailbox_create_shared'),
  '/(nucleus)/m/email/marketing/campaigns ?/create': tool('email.campaign_create'),
  '/(nucleus)/m/email/marketing/campaigns/[id] ?/delete': tool('email.campaign_delete'),
  '/(nucleus)/m/email/marketing/campaigns/[id] ?/pause': tool('email.campaign_pause'),
  '/(nucleus)/m/email/marketing/campaigns/[id] ?/resume': tool('email.campaign_resume'),
  '/(nucleus)/m/email/marketing/campaigns/[id] ?/save': tool('email.campaign_update'),
  '/(nucleus)/m/email/marketing/campaigns/[id] ?/schedule': tool('email.campaign_schedule'),
  '/(nucleus)/m/email/marketing/emails ?/create': tool('email.template_create'),
  '/(nucleus)/m/email/marketing/emails ?/tags': tool('email.template_set_meta'),
  '/(nucleus)/m/email/marketing/emails/[id] ?/delete': tool('email.template_delete'),
  '/(nucleus)/m/email/marketing/emails/[id] ?/save': tool('email.template_update'),
  '/(nucleus)/m/email/marketing/emails/[id] ?/test': tool('email.template_send_test'),
  '/(nucleus)/m/email/marketing/emails/[id] ?/saveSection': tool('email.section_save'),
  '/(nucleus)/m/email/marketing/emails/[id] ?/sendTo': tool('email.send_template'),
  // Makes the campaign and schedules it in one go (email.campaign_create, then this).
  '/(nucleus)/m/email/marketing/emails/[id] ?/send': tool('email.campaign_schedule'),
  // The builder's AI panels: drafts into the unsaved email (email.template_ai_* save for the agent and the CLI).
  '/(nucleus)/m/email/marketing/emails/[id]/ai/compose POST': noEffect(AI_DRAFT),
  '/(nucleus)/m/email/marketing/emails/[id]/ai/copy POST': noEffect(AI_DRAFT),
  '/(nucleus)/m/email/marketing/emails/[id]/ai/subjects POST': tool('email.template_ai_subjects'),
  '/(nucleus)/m/email/marketing/emails/[id]/ai/edit POST': noEffect(AI_DRAFT),
  '/(nucleus)/m/email/marketing/emails/[id]/ai/edit DELETE': noEffect(VIEW_STATE),
  '/(nucleus)/m/email/marketing/design ?/notes': tool('email.design_update'),
  '/(nucleus)/m/email/marketing/design ?/tokens': tool('email.design_update'),
  '/(nucleus)/m/email/marketing/design ?/accept': tool('email.design_accept'),
  '/(nucleus)/m/email/marketing/design ?/dismiss': tool('email.design_proposal_dismiss'),
  '/(nucleus)/m/email/marketing/design ?/asset': tool('email.asset_update'),
  '/(nucleus)/m/email/marketing/design ?/deleteAsset': tool('email.asset_delete'),
  '/(nucleus)/m/email/marketing/design ?/section': tool('email.section_save'),
  '/(nucleus)/m/email/marketing/design ?/deleteSection': tool('email.section_delete'),
  '/(nucleus)/m/email/marketing/design ?/reapply': tool('email.section_reapply'),
  '/(nucleus)/m/email/marketing/design/infer POST': tool('email.design_infer'),
  '/(nucleus)/m/email/marketing/design/sections/[id]/ai POST': noEffect(AI_DRAFT),
  '/(nucleus)/m/email/marketing/flows ?/create': tool('email.flow_create'),
  '/(nucleus)/m/email/marketing/flows/[id] ?/delete': tool('email.flow_delete'),
  '/(nucleus)/m/email/marketing/flows/[id] ?/save': tool('email.flow_update'),
  '/(nucleus)/m/email/marketing/flows/[id] ?/status': tool('email.flow_set_status'),
  '/(nucleus)/m/email/marketing/lists ?/create': tool('email.list_create'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/add': tool('email.contact_add'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/delete': tool('email.list_delete'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/import': tool('email.list_import'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/remove': tool('email.contact_remove'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/settings': tool('email.list_update'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/contact': tool('email.contact_update'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/duplicate': tool('email.list_duplicate'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/removeMany': tool('email.contacts_bulk_remove'),
  '/(nucleus)/m/email/marketing/lists/[id] ?/resend': tool('email.contact_resend_confirmation'),
  '/(nucleus)/m/email/marketing/lists/[id]/confirmation ?/design': tool('email.list_confirmation_template_create'),
  '/(nucleus)/m/email/marketing/lists/[id]/confirmation ?/save': tool('email.list_set_confirmation'),
  '/(nucleus)/m/email/senders ?/add': tool('email.sender_add'),
  '/(nucleus)/m/email/senders ?/makeDefault': tool('email.sender_set_default'),
  '/(nucleus)/m/email/senders ?/remove': tool('email.sender_remove'),
  '/(nucleus)/m/email/setup ?/addDomain': tool('email.domain_add'),
  '/(nucleus)/m/email/setup ?/events': tool('email.setup_events'),
  '/(nucleus)/m/email/setup ?/receiving': tool('email.setup_receiving'),
  '/(nucleus)/m/email/setup ?/test': tool('email.send_mail'),
  '/(nucleus)/m/email/reputation ?/check': tool('email.reputation_check'),
  '/(nucleus)/m/email/reputation ?/resume': tool('email.reputation_resume'),
  '/(nucleus)/m/email/suppression ?/add': tool('email.suppression_add'),
  '/(nucleus)/m/email/suppression ?/addMany': tool('email.suppression_add_many'),
  '/(nucleus)/m/email/suppression ?/remove': tool('email.suppression_remove'),
  '/(nucleus)/m/email/templates ?/create': tool('email.template_create'),
  '/(nucleus)/m/email/templates/[id] ?/delete': tool('email.template_delete'),
  '/(nucleus)/m/email/templates/[id] ?/save': tool('email.template_update'),
  '/(nucleus)/m/email/webhooks ?/create': tool('email.webhook_create'),
  '/(nucleus)/m/email/webhooks/[id] ?/delete': tool('email.webhook_delete'),
  '/(nucleus)/m/email/webhooks/[id] ?/retry': tool('email.webhook_retry'),
  '/(nucleus)/m/email/webhooks/[id] ?/reveal': tool('email.webhook_secret_reveal'),
  '/(nucleus)/m/email/webhooks/[id] ?/rotate': tool('email.webhook_rotate_secret'),
  '/(nucleus)/m/email/webhooks/[id] ?/save': tool('email.webhook_update'),
  '/(nucleus)/m/email/webhooks/[id] ?/status': tool('email.webhook_set_status'),
  '/(nucleus)/m/email/webhooks/[id] ?/test': tool('email.webhook_test'),
  '/(nucleus)/m/email/templates/[id] ?/test': tool('email.template_send_test'),
  // The public campaign API (API keys): the same service calls as the campaign tools.
  '/api/mail/campaigns POST': tool('email.campaign_create'),
  '/api/mail/campaigns/[id] DELETE': tool('email.campaign_delete'),
  '/api/mail/campaigns/[id] PATCH': tool('email.campaign_update'),
  '/api/mail/campaigns/[id]/pause POST': tool('email.campaign_pause'),
  '/api/mail/campaigns/[id]/resume POST': tool('email.campaign_resume'),
  '/api/mail/campaigns/[id]/schedule POST': tool('email.campaign_schedule'),
  '/api/mail/send POST': transport(API_KEY_ENDPOINT),
  '/api/mail/ses-events POST': transport(WEBHOOK),
  '/api/mail/ses-inbound POST': transport(WEBHOOK),
  '/api/mail/subscribe POST': transport(API_KEY_ENDPOINT),
  '/api/mail/templates/preview POST': noEffect(PREVIEW),
  '/api/mail/unsubscribe/[token] POST': transport(PUBLIC),
  // plan/phase-support.md §7: a module's public visitor surface (no account; the module serves it).
  '/pub/[...path] POST': transport(PUBLIC),
  '/pub/[...path] PUT': transport(PUBLIC),
  '/pub/[...path] PATCH': transport(PUBLIC),
  '/pub/[...path] DELETE': transport(PUBLIC),
  '/api/mail/asset-upload POST': tool('email.asset_upload'),
  '/api/mail/to-html POST': noEffect(PREVIEW),
  // Owlery's public API v1 (API keys, src/lib/server/mail/api-v1): the same services as the email tools.
  // Owlery's /api/v1/campaigns/*: the same handler as /api/mail/campaigns/* (src/lib/server/mail/api-campaigns-route.ts).
  '/api/v1/campaigns POST': tool('email.campaign_create'),
  '/api/v1/campaigns/[id] DELETE': tool('email.campaign_delete'),
  '/api/v1/campaigns/[id] PATCH': tool('email.campaign_update'),
  '/api/v1/campaigns/[id]/pause POST': tool('email.campaign_pause'),
  '/api/v1/campaigns/[id]/resume POST': tool('email.campaign_resume'),
  '/api/v1/campaigns/[id]/schedule POST': tool('email.campaign_schedule'),
  '/api/v1/contactBooks POST': transport(API_KEY_ENDPOINT),
  '/api/v1/contactBooks/[id] DELETE': transport(API_KEY_ENDPOINT),
  '/api/v1/contactBooks/[id] PATCH': transport(API_KEY_ENDPOINT),
  '/api/v1/contactBooks/[id]/contacts POST': transport(API_KEY_ENDPOINT),
  '/api/v1/contactBooks/[id]/contacts/[contactId] DELETE': transport(API_KEY_ENDPOINT),
  '/api/v1/contactBooks/[id]/contacts/[contactId] PATCH': transport(API_KEY_ENDPOINT),
  '/api/v1/contactBooks/[id]/contacts/[contactId] PUT': transport(API_KEY_ENDPOINT),
  '/api/v1/contactBooks/[id]/contacts/bulk DELETE': transport(API_KEY_ENDPOINT),
  '/api/v1/contactBooks/[id]/contacts/bulk POST': transport(API_KEY_ENDPOINT),
  '/api/v1/domains POST': transport(API_KEY_ENDPOINT),
  '/api/v1/domains/[id] DELETE': transport(API_KEY_ENDPOINT),
  '/api/v1/domains/[id]/verify POST': transport(API_KEY_ENDPOINT),
  '/api/v1/emails POST': transport(API_KEY_ENDPOINT),
  '/api/v1/emails/[emailId] PATCH': transport(API_KEY_ENDPOINT),
  '/api/v1/emails/[emailId]/cancel POST': transport(API_KEY_ENDPOINT),
  '/api/v1/emails/batch POST': transport(API_KEY_ENDPOINT),
  '/api/domains/connected POST': tool('email.domain_add'),
  '/api/domains/connected/[id]/check POST': tool('email.domain_recheck'),
  '/api/domains/purchases POST': human(MONEY),
  '/api/ai-credit POST': human(AI_CREDIT),
  '/api/onboarding/hosted-address POST': tool('domains.use_hosted_address'),
  '/api/onboarding/sender POST': tool('email.sender_set_default'),
  '/mail/confirm/[token] ?/default': transport(PUBLIC),
  '/mail/subscribe/[listId] ?/default': transport(PUBLIC),
  '/(nucleus)/book/[slug] ?/book': transport(PUBLIC),
  '/mail/unsubscribe/[token] ?/default': transport(PUBLIC),

  // ─── Contacts (Email › People) ────────────────────────────────────────────
  '/(nucleus)/m/email/people ?/delete': tool('contacts.delete'),
  '/(nucleus)/m/email/people ?/log': tool('contacts.log_contact'),
  '/(nucleus)/m/email/people/[id] ?/delete': tool('contacts.delete'),
  '/(nucleus)/m/email/people/[id] ?/log': tool('contacts.log_contact'),
  '/(nucleus)/m/email/people/[id] ?/save': tool('contacts.update'),
  '/(nucleus)/m/email/people/[id] ?/share': tool('contacts.set_shared'),
  '/(nucleus)/m/email/people/import ?/import': tool('contacts.import'),
  '/(nucleus)/m/email/people/import ?/preview': noEffect(PREVIEW),
  '/(nucleus)/m/email/people/new ?/default': tool('contacts.create'),
  '/(nucleus)/m/email/people/pipeline ?/log': tool('contacts.log_contact'),
  '/(nucleus)/m/email/people/pipeline ?/update': tool('contacts.update'),
  '/(nucleus)/m/email/people/settings ?/company': tool('contacts.set_company_default_visibility'),
  '/(nucleus)/m/email/people/settings ?/mine': tool('contacts.set_my_default_visibility'),
  '/api/contacts/extract POST': noEffect(AI_DRAFT),
  '/api/contacts/next-up POST': noEffect(AI_DRAFT),
  '/api/contacts/sharing POST': tool('contacts.share_many'),

  // ─── Memory ───────────────────────────────────────────────────────────────
  '/(nucleus)/m/memory/projects/roadmap ?/add': tool('roadmap.add_item'),
  '/(nucleus)/m/memory/projects/roadmap ?/update': tool('roadmap.update_item'),
  '/(nucleus)/m/memory/questions ?/answer': tool('questions.answer'),
  '/(nucleus)/m/memory/questions ?/ask': tool('questions.ask'),
  '/(nucleus)/m/memory/questions ?/close': tool('questions.close'),
  '/(nucleus)/m/memory/questions ?/delete': tool('questions.delete'),
  '/(nucleus)/m/memory/questions ?/edit_answer': tool('questions.edit_answer'),
  '/(nucleus)/m/memory/reminders ?/complete': tool('reminders.complete'),
  '/(nucleus)/m/memory/reminders ?/create': tool('reminders.create'),
  '/(nucleus)/m/memory/reminders ?/delete': tool('reminders.delete'),
  '/(nucleus)/m/memory/reminders ?/pause': tool('reminders.pause'),
  '/(nucleus)/m/memory/reminders ?/resume': tool('reminders.resume'),
  '/(nucleus)/m/memory/reminders ?/snooze': tool('reminders.snooze'),
  '/(nucleus)/m/memory/reminders ?/update': tool('reminders.update'),
  '/(nucleus)/m/memory/settings ?/deleteAll': human(WIPE),
  '/(nucleus)/m/memory/settings ?/deleteArchived': tool('memory.delete_archived_thoughts'),
  '/(nucleus)/m/memory/settings ?/settings': tool('notifications.settings_set'),
  // Company brain maintenance (owner, 2026-12-04): the admin's buttons for the brain's admin tools.
  '/(nucleus)/m/memory/settings ?/retryFailed': tool('brain.intake_retry'),
  '/(nucleus)/m/memory/settings ?/resendAll': tool('brain.intake_backfill'),
  '/(nucleus)/m/memory/settings ?/rebuildWiki': tool('brain.wiki_rebuild'),
  '/(nucleus)/m/memory/settings ?/rebuildGraph': tool('brain.graph_rebuild'),
  // Company brain › Wiki (owner, 2026-12-10): "Correct this page".
  '/(nucleus)/m/memory/wiki ?/correct': tool('brain.wiki_correct'),
  '/(nucleus)/m/memory/projects ?/status': tool('memory.set_project_status'),
  '/(nucleus)/m/memory/projects ?/order': tool('memory.set_projects_board_order'),
  '/(nucleus)/m/memory/tasks ?/comment': tool('tasks.comment'),
  '/(nucleus)/m/memory/tasks ?/complete': tool('tasks.complete'),
  '/(nucleus)/m/memory/tasks ?/seen': tool('tasks.mark_seen'),
  '/api/capture/category POST': tool('memory.set_thought_category'),
  '/api/tasks/closures/[closureId]/applause POST': tool('tasks.applaud'),
  '/api/tasks/closures/[closureId]/applause DELETE': tool('tasks.unapplaud'),
  '/api/capture/confirm POST': tool('memory.capture_thought'),
  '/api/capture/edit POST': tool('memory.edit_thought'),
  '/api/capture/enrich-retry POST': tool('memory.retry_enrichment'),
  '/api/capture/interpret POST': tool('memory.capture_thought'),
  '/api/capture/relink POST': tool('memory.relink_thought'),
  '/api/capture/submit POST': tool('memory.capture_thought'),
  '/api/capture/transcribe POST': transport(SPEECH),
  '/api/capture/transcribe-chunk POST': transport(SPEECH),
  '/api/entities/[entityId] DELETE': tool('memory.delete_entity'),
  '/api/entities/[entityId] PATCH': tool('memory.update_entity'),
  '/api/entities/[entityId]/sync POST': tool('memory.sync_entity'),
  '/api/graph/rearrange POST': tool('memory.clean_up_graph'),
  '/api/grounding/onboarding-welcome-push POST': transport(PUSH),
  '/api/grounding/question POST': tool('memory.answer_check_in'),
  '/api/memories DELETE': human(WIPE),
  '/api/retrieval/search POST': tool('memory.retrieve_thoughts'),
  '/api/scheduled-tasks/[taskId] DELETE': tool('memory.stop_scheduled_task'),
  '/api/scheduled-tasks/[taskId] PATCH': tool('memory.pause_scheduled_task'),
  '/api/scheduled-tasks/[taskId] POST': tool('memory.run_scheduled_task'),
  '/api/scheduled-tasks/[taskId]/retry POST': tool('memory.retry_scheduled_task_step'),
  '/api/temporal-events/[id] DELETE': tool('memory.delete_task'),
  '/api/temporal-events/[id]/action POST': tool('memory.set_timeline_item_status'),
  '/api/text-files POST': tool('memory.create_text_file'),
  '/api/text-files/[fileId] DELETE': tool('memory.delete_text_file'),
  '/api/text-files/[fileId] PATCH': tool('memory.update_text_file'),
  '/api/text-files/[fileId]/visibility POST': tool('memory.set_text_file_visibility'),
  '/api/thoughts/[thoughtId] DELETE': tool('memory.delete_thought'),
  '/api/thoughts/[thoughtId] PATCH': tool('memory.set_thought_status'),
  '/api/thoughts/[thoughtId]/text-files POST': tool('memory.link_text_file'),
  '/api/thoughts/[thoughtId]/text-files/[fileId] DELETE': tool('memory.unlink_text_file'),
  '/api/dates/parse POST': tool('dates.parse'),
  '/api/timeline/parse-date-range POST': noEffect(
    'A helper: parses a typed date range for the timeline filter.',
  ),
  '/api/timeline/plan-week POST': noEffect(AI_DRAFT),
  '/api/timeline/projects POST': tool('memory.create_project'),
  '/api/timeline/projects/[entityId]/deadline POST': tool('memory.set_project_deadline'),
  '/api/timeline/projects/[entityId]/dismiss POST': tool('memory.dismiss_project'),
  '/api/timeline/projects/[entityId]/focus POST': tool('memory.set_project_focus'),
  '/api/timeline/projects/[entityId]/milestones POST': tool('memory.set_project_milestone'),
  '/api/timeline/projects/[entityId]/order POST': tool('memory.order_project_task'),
  '/api/timeline/projects/[entityId]/review POST': noEffect(AI_DRAFT),
  '/api/timeline/projects/[entityId]/review/apply POST': tool('memory.apply_project_review'),
  '/api/timeline/projects/[entityId]/update PUT': tool('memory.rename_project'),
  '/api/timeline/projects/[entityId]/visibility POST': tool('memory.set_project_visibility'),
  '/api/timeline/projects/assign POST': tool('memory.assign_thought_project'),
  '/api/agents/[id]/assign POST': tool('memory.assign_thought_to_agent'),
  '/api/agents/[id]/projects POST': tool('memory.bind_agent_project'),
  '/api/agents/[id]/projects/[projectId] DELETE': tool('memory.unbind_agent_project'),

  // ─── Website ──────────────────────────────────────────────────────────────
  '/(nucleus)/m/website/apps/[name] ?/deploy': tool('website.app_deploy'),
  '/(nucleus)/m/website/apps/[name] ?/env': tool('website.app_env_set'),
  '/(nucleus)/m/website/apps/[name] ?/envDelete': tool('website.app_env_delete'),
  '/(nucleus)/m/website/apps/[name] ?/envReveal': tool('website.app_env_reveal'),
  '/(nucleus)/m/website/apps/[name] ?/mailDisable': tool('website.app_mail_disable'),
  '/(nucleus)/m/website/apps/[name] ?/mailEnable': tool('website.app_mail_enable'),
  '/(nucleus)/m/website/apps/[name] ?/remove': tool('website.app_remove'),
  '/(nucleus)/m/website/apps/[name] ?/secretSet': tool('substrate.secret_set'),
  '/m/website/apps/[name]/deploy POST': tool('website.app_deploy'),
  '/m/website/apps/[name]/diagnose POST': tool('website.app_diagnose'),
  '/(nucleus)/m/website/apps/new ?/connect': tool('website.github_connect_repo'),
  '/(nucleus)/m/website/apps/new ?/deploy': tool('website.app_deploy'),
  '/(nucleus)/m/website/apps/new ?/deployKeyCancel': tool('website.github_deploy_key_delete'),
  '/(nucleus)/m/website/apps/new ?/deployKeyCheck': tool('website.github_deploy_key_check'),
  '/(nucleus)/m/website/apps/new ?/deployKeyCreate': tool('website.github_deploy_key_create'),
  '/(nucleus)/m/website/apps/new ?/disconnect': tool('website.github_disconnect_repo'),
  '/(nucleus)/m/website/apps/new ?/inspect': tool('website.github_inspect_repo'),
  '/m/website/apps/suggest POST': tool('website.app_suggest_contract'),
  '/(nucleus)/s/[slug] ?/deletePage': tool('website.delete_page'),
  '/api/github/webhook POST': transport(WEBHOOK),
  '/api/website/contact POST': transport(PUBLIC),
  '/api/onboarding/founding POST': tool('website.found_company'),

  // ─── Brand ────────────────────────────────────────────────────────────────
  '/api/brand/corpus POST': tool('brand.corpus_list'),
  '/api/brand/corpus/similar POST': tool('brand.corpus_similar'),
  '/api/brand/design/assets POST': tool('brand.design_asset_add'),
  '/api/brand/design/assets/[id] DELETE': tool('brand.design_asset_remove'),
  '/api/brand/design/draft POST': tool('brand.design_draft'),
  '/api/brand/design/sets/[setId] POST': tool('brand.design_save'),
  '/api/brand/extract/accept POST': tool('brand.extract_accept'),
  '/api/brand/extract/guide POST': tool('brand.extract_guide_start'),
  '/api/brand/extract/judge POST': tool('brand.extract_judge'),
  '/api/brand/extract/propose POST': tool('brand.extract_propose'),
  '/api/brand/extract/read POST': tool('brand.extract_read'),
  '/api/brand/extract/session/[id] POST': tool('brand.extract_session_get'),
  '/api/brand/extract/start POST': tool('brand.extract_start'),
  '/api/brand/guide DELETE': tool('brand.guide_reset'),
  '/api/brand/guide PATCH': tool('brand.guide_save'),
  '/api/brand/guide/decide POST': tool('brand.guide_decide'),
  '/api/brand/guide/pictures POST': tool('brand.guide_picture_add'),
  '/api/brand/guide/review POST': tool('brand.guide_review'),
  '/api/brand/guide/suggest POST': tool('brand.guide_suggest'),
  '/api/brand/material/export POST': tool('brand.material_export'),
  '/api/brand/material/texts POST': tool('brand.material_text_suggest'),
  '/api/brand/personas POST': tool('brand.persona_create'),
  '/api/brand/personas/[id] DELETE': tool('brand.persona_delete'),
  '/api/brand/personas/[id] PATCH': tool('brand.persona_update'),
  '/api/brand/personas/draft POST': tool('brand.persona_draft'),
  '/api/brand/selection/matches POST': tool('brand.selection_matches'),
  '/api/brand/social/designed POST': tool('brand.social_post_design'),
  '/api/brand/social/posts POST': tool('brand.social_post_upload'),
  '/api/brand/social/posts/[id] DELETE': tool('brand.social_post_delete'),
  '/api/brand/social/posts/[id] PATCH': tool('brand.social_post_update'),
  '/api/brand/social/posts/[id]/captions POST': tool('brand.social_caption_suggest'),
  '/api/brand/social/posts/[id]/media POST': tool('brand.social_media_add'),
  '/api/brand/social/posts/[id]/media PUT': tool('brand.social_media_reorder'),
  '/api/brand/social/posts/[id]/media/[mediaId] DELETE': tool('brand.social_media_remove'),
  '/api/brand/social/posts/[id]/media/[mediaId] PUT': tool('brand.social_media_replace'),
  '/api/brand/style/adapt POST': tool('brand.style_adapt'),
  '/api/brand/visual-sets POST': tool('brand.visual_set_create'),
  '/api/brand/visual-sets/[id] POST': tool('brand.visual_set_get'),
  '/api/brand/visual-sets/[id]/use POST': tool('brand.style_use'),
  '/api/brand/visual-sets/[id]/update POST': tool('brand.visual_set_update'),

  // ─── Drive ────────────────────────────────────────────────────────────────
  '/api/drive/apps/[previewId] DELETE': tool('drive.app_stop'),
  '/api/drive/archive DELETE': tool('drive.unarchive'),
  '/api/drive/artifacts/[id] PUT': tool('artifacts.update'),
  '/api/drive/artifacts/[id]/pdf POST': tool('artifacts.export_pdf'),
  '/api/drive/artifacts/[id]/pptx POST': tool('artifacts.export_pptx'),
  '/api/drive/archive POST': tool('drive.archive'),
  '/api/drive/archive/suggestions POST': tool('drive.suggest_archive'),
  '/api/drive/folder-suggestions POST': tool('drive.folder_suggestions_refresh'),
  '/api/drive/folder-suggestions/accept POST': tool('drive.folder_suggestion_accept'),
  '/api/drive/folder-suggestions/dismiss POST': tool('drive.folder_suggestion_dismiss'),
  '/api/drive/batch/move POST': tool('drive.move_many'),
  '/api/drive/batch/restore POST': tool('drive.restore_many'),
  '/api/drive/batch/share POST': tool('drive.share_many'),
  '/api/drive/batch/trash POST': tool('drive.trash_many'),
  '/api/drive/documents POST': tool('drive.create_document'),
  '/api/drive/files/[id]/content PUT': tool('drive.save_file_bytes'),
  '/api/drive/files/[id]/lock DELETE': transport(EDIT_LOCK),
  '/api/drive/files/[id]/lock POST': transport(EDIT_LOCK),
  '/api/drive/files/[id]/lock PUT': transport(EDIT_LOCK),
  '/api/drive/files/[id]/pdf POST': tool('drive.sheet_export_pdf'),
  '/api/drive/files/[id]/revisions POST': tool('drive.restore_revision'),
  '/api/drive/files/[id]/revisions/changes POST': tool('drive.summarize_revision_diff'),
  '/api/drive/files/[id]/revisions/keep POST': tool('drive.set_keep_revisions'),
  '/api/drive/files/[id]/sheet-live/join POST': tool('drive.sheet_live_join'),
  '/api/drive/files/[id]/sheet-live/presence POST': transport(SHEET_PRESENCE),
  '/api/drive/files/[id]/sheet-live/submit POST': tool('drive.sheet_live_submit'),
  '/api/drive/files/[id]/text PUT': tool('drive.write_text'),
  '/api/drive/files/[id]/xlsx-copy POST': tool('drive.make_xlsx_copy'),
  '/api/drive/folders POST': tool('drive.create_folder'),
  '/api/drive/folders/[id]/app DELETE': tool('drive.app_stop'),
  '/api/drive/folders/[id]/app POST': tool('drive.app_run'),
  '/api/drive/items/[type]/[id] DELETE': tool('drive.trash'),
  '/api/drive/items/[type]/[id] PATCH': tool('drive.rename'),
  '/api/drive/items/[type]/[id]/archive DELETE': tool('drive.unarchive'),
  '/api/drive/items/[type]/[id]/archive POST': tool('drive.archive'),
  '/api/drive/items/[type]/[id]/grants PUT': tool('drive.set_sharing'),
  '/api/drive/items/[type]/[id]/restore POST': tool('drive.restore'),
  '/api/drive/upload POST': tool('drive.upload'),
  // A big file in parts (wish 39774b9d): the same drive.upload, its bytes sent over several requests.
  '/api/drive/upload/sessions POST': tool('drive.upload'),
  '/api/drive/upload/sessions/[id] PUT': tool('drive.upload'),
  '/api/drive/upload/sessions/[id] DELETE': tool('drive.upload'),
  '/api/drive/upload/sessions/[id]/finish POST': tool('drive.upload'),

  // ─── Messages ─────────────────────────────────────────────────────────────
  '/api/messages/channels POST': tool('messages.create_channel'),
  '/api/messages/conversations/[id] DELETE': tool('messages.delete_conversation'),
  '/api/messages/conversations/[id]/hide DELETE': tool('messages.show_conversation'),
  '/api/messages/conversations/[id]/hide POST': tool('messages.hide_conversation'),
  '/api/messages/conversations/[id]/attachments POST': tool('messages.upload_attachments'),
  '/api/messages/conversations/[id]/messages POST': tool('messages.post'),
  '/api/messages/conversations/[id]/name PUT': tool('messages.rename_conversation'),
  '/api/messages/conversations/[id]/read POST': tool('messages.mark_read'),
  '/api/messages/dms POST': tool('messages.open_dm'),
  '/api/messages/messages/[id] DELETE': tool('messages.delete'),
  '/api/messages/messages/[id] PATCH': tool('messages.edit'),
  '/api/messages/messages/[id]/reactions POST': tool('messages.react'),
  '/api/messages/presence POST': transport(HEARTBEAT),
  '/(nucleus)/browser/[coworkerId] ?/take': tool('browser.take_control'),
  '/(nucleus)/browser/[coworkerId] ?/handBack': tool('browser.hand_back'),
  '/api/browser/[coworkerId]/input POST': transport('Mouse and keys of a person who has control of a co-worker’s browser (browser.take_control): a password may be among them, so it is never a tool call, logged or stored.'),
  '/api/presence/cursors POST': transport('A person’s live cursor on the page they have open, shown to the others there (pointer plumbing; who is where is messages.presence).'),
  '/api/messages/presence PUT': tool('messages.set_do_not_disturb'),
  '/api/messages/presence/where PUT': tool('messages.set_share_where'),
  '/api/messages/questions/[personId] POST': tool('questions.ask'),
  '/api/messages/questions/[personId]/answer POST': tool('questions.answer'),
  '/api/messages/viewing POST': transport(HEARTBEAT),

  // ─── Calls ────────────────────────────────────────────────────────────────
  '/api/calls POST': tool('calls.start'),
  '/api/calls/[id]/accept POST': human(CALL_PRESENCE),
  '/api/calls/[id]/agenda PUT': tool('calls.agenda_set'),
  '/api/calls/[id]/agenda/next POST': tool('calls.agenda_next'),
  '/api/calls/[id]/agenda/tick POST': tool('calls.agenda_tick'),
  '/api/calls/[id]/brain POST': tool('calls.brain_set'),
  '/api/calls/[id]/brain/answers/[answerId]/share POST': tool('calls.brain_share_answer'),
  '/api/calls/[id]/brain/ask POST': transport(CHAT),
  '/api/calls/[id]/cancel POST': tool('calls.cancel'),
  '/api/calls/[id]/brain/recap POST': tool('calls.brain_recap'),
  '/api/calls/[id]/recap/todos POST': tool('calls.recap_todos_take'),
  '/api/calls/[id]/transcript/summary POST': tool('calls.transcript_summary'),
  '/api/calls/[id]/call-transcription POST': tool('calls.transcription_set'),
  '/api/calls/[id]/chat POST': tool('calls.chat_post'),
  '/api/calls/[id]/chat/images POST': tool('calls.chat_post_image'),
  '/api/calls/[id]/decline POST': human(CALL_PRESENCE),
  '/api/calls/[id]/guests POST': tool('calls.invite_guests'),
  '/api/calls/[id]/guests/[guestId] DELETE': tool('calls.remove_guest'),
  '/api/calls/[id]/hangup POST': human(CALL_PRESENCE),
  '/api/calls/[id]/members POST': tool('calls.invite_members'),
  '/api/calls/[id]/mute POST': tool('calls.mute'),
  '/api/calls/[id]/transcript DELETE': tool('calls.transcript_delete'),
  '/api/calls/[id]/transcript POST': transport(SPEECH),
  '/api/calls/[id]/transcription POST': human(CALL_CONSENT),
  '/api/calls/guest/[token]/agenda/next POST': human(CALL_GUEST),
  '/api/calls/guest/[token]/agenda/tick POST': human(CALL_GUEST),
  '/api/calls/guest/[token]/call-transcription POST': human(CALL_GUEST),
  '/api/calls/guest/[token]/chat POST': human(CALL_GUEST),
  '/api/calls/guest/[token]/chat/images POST': human(CALL_GUEST),
  '/api/calls/guest/[token]/join POST': human(CALL_GUEST),
  '/api/calls/guest/[token]/leave POST': human(CALL_GUEST),
  '/api/calls/guest/[token]/transcript POST': transport(SPEECH),
  '/api/calls/guest/[token]/transcription POST': human(CALL_GUEST),
  '/api/calls/livekit POST': transport(WEBHOOK),
  '/api/calls/meetings POST': tool('calls.schedule'),
  '/api/calls/missed-seen POST': tool('calls.mark_missed_seen'),
  '/api/calls/settings PUT': tool('calls.settings_set'),

  // ─── Contribute ───────────────────────────────────────────────────────────
  '/api/contribute POST': tool('contribute.propose'),
  '/api/contribute/[id] PATCH': tool('contribute.update'),
  '/api/contribute/[id]/share DELETE': human(CONSENT_HUB),
  '/api/contribute/[id]/vote POST': tool('contribute.vote'),
  '/api/contribute/check POST': noEffect(AI_DRAFT),

  // ─── Assistant ────────────────────────────────────────────────────────────
  '/api/chat POST': transport(CHAT),
  '/api/assistant/attachments POST': transport(CHAT),
  '/api/assistant/route POST': tool('memory.route_input'),
  '/api/agent/runs/[id] PATCH': tool('assistant.conversation_rename'),
  '/api/assistant/conversation/compact POST': tool('assistant.conversation_compact'),
  '/api/tts POST': transport(SPEECH),
  '/api/voice/transcribe POST': transport(SPEECH),

  // ─── Members and the person ───────────────────────────────────────────────
  // AI Co-workers top-level page and Settings → Co-workers / Org chart: clients of coworkers.* / org.*.
  '/(nucleus)/coworkers ?/create': tool('coworkers.create'),
  '/(nucleus)/coworkers ?/disable': tool('coworkers.disable'),
  '/(nucleus)/coworkers ?/enable': tool('coworkers.enable'),
  '/(nucleus)/coworkers ?/procedureRestore': tool('coworkers.procedure_restore'),
  '/(nucleus)/coworkers ?/procedureSetEnabled': tool('coworkers.procedure_set_enabled'),
  '/(nucleus)/coworkers ?/procedureUpdate': tool('coworkers.procedure_update'),
  '/(nucleus)/coworkers ?/remove': tool('coworkers.remove'),
  '/(nucleus)/coworkers ?/rhythmCreate': tool('coworkers.rhythm_create'),
  '/(nucleus)/coworkers ?/rhythmDelete': tool('coworkers.rhythm_delete'),
  '/(nucleus)/coworkers ?/rhythmRunNow': tool('coworkers.rhythm_run_now'),
  '/(nucleus)/coworkers ?/rhythmUpdate': tool('coworkers.rhythm_update'),
  '/(nucleus)/coworkers ?/setPosition': tool('org.set_position'),
  '/(nucleus)/coworkers ?/update': tool('coworkers.update'),
  // Settings → Co-workers and the org chart (plan/phase-ai-coworkers.md C5): clients of coworkers.* / org.*.
  // C6: rhythms (Settings → Co-workers) and the Needs-you Got it (posted from the dashboard to the profile).
  '/(nucleus)/settings/org/[id] ?/noticeSeen': tool('coworkers.notice_seen'),
  // C7: "Would pick up" on a co-worker's profile — which sources it notices, a person's mark on a decision, "Not useful" on something it noticed, and stopping an open job.
  '/(nucleus)/_embed/coworkers/seat-runs ?/eventSubscriptions': tool('coworkers.event_subscriptions_set'),
  '/(nucleus)/_embed/coworkers/seat-runs ?/jobStop': tool('coworkers.job_stop'),
  '/(nucleus)/_embed/coworkers/seat-runs ?/labelDecision': tool('decisions.label'),
  '/(nucleus)/_embed/coworkers/seat-runs ?/matterClose': tool('coworkers.matter_close'),
  '/(nucleus)/settings/org ?/setPosition': tool('org.set_position'),
  // CB2: a decision question's answer buttons in the dashboard's Needs you.
  '/(nucleus) ?/decisionAnswer': tool('decisions.answer'),
  // Wish 75a4e570: What's happening's Refresh on the dashboard.
  '/(nucleus) ?/patternsRefresh': tool('dashboard.patterns_refresh'),
  // Wish 57d4249f: hiding/showing and reordering the dashboard's sections.
  '/(nucleus) ?/setSections': tool('dashboard.set_sections'),
  // Wish 10323d4d: ticking off a Needs-you item (and its Undo) for the person only.
  '/(nucleus) ?/inboxDone': tool('dashboard.inbox_done'),
  '/(nucleus) ?/inboxUndone': tool('dashboard.inbox_undone'),
  // Wish b62eee0d: the Recap section's Make it now.
  '/(nucleus) ?/recapRunNow': tool('recap.run_now'),
  '/(nucleus)/settings/members ?/billing': human('Opens Stripe’s customer portal with a one-person link to the card and the invoices: the owner’s own act.'),
  '/(nucleus)/settings/members ?/createGroup': tool('members.group_create'),
  '/(nucleus)/settings/members ?/deleteGroup': tool('members.group_delete'),
  '/(nucleus)/settings/members ?/invite': tool('members.invite'),
  '/(nucleus)/settings/members ?/remove': tool('members.remove'),
  '/(nucleus)/settings/company ?/setCompanyLanguage': tool('members.set_company_language'),
  '/(nucleus)/settings/members ?/setOpenJoin': tool('members.set_open_join'),
  '/(nucleus)/settings/members ?/setRole': tool('members.set_role'),
  '/(nucleus)/settings/members ?/updateGroup': tool('members.group_update'),
  // Wishes 2026-12-03 stream M: a lightning question's one-tap answer (brain page, Projects, dashboard).
  '/api/memory/lightning POST': tool('memory.lightning_answer'),
  '/api/onboarding/name POST': tool('members.set_my_called'),
  '/api/people/avatar/upload POST': tool('coworkers.avatar_upload'),
  '/api/profile PUT': tool('members.set_my_name'),
  '/api/profile/avatar POST': tool('members.set_my_picture'),
  '/api/profile/appearance PUT': tool('members.set_my_appearance'),
  '/api/profile/cursor-sharing PUT': tool('members.set_my_cursor_sharing'),

  // ─── Settings and the kernel ──────────────────────────────────────────────
  '/(nucleus)/settings ?/backupRemove': tool('members.remove_my_backup_email'),
  '/(nucleus)/settings ?/backupSet': tool('members.set_my_backup_email'),
  '/(nucleus)/settings ?/backupVerify': tool('members.verify_my_backup_email'),
  '/(nucleus)/settings ?/changeEmail': human(SIGN_IN),
  '/(nucleus)/settings ?/interactionsBackfill': tool('interactions.backfill'),
  '/(nucleus)/settings ?/setInteractions': tool('interactions.set_my_participation'),
  '/(nucleus)/settings ?/setLanguage': tool('members.set_my_language'),
  '/(nucleus)/settings/backups ?/check': noEffect(
    'Verifies one backup end to end (download, decrypt, hash); writes nothing.',
  ),
  '/(nucleus)/settings/backups ?/run': tool('kernel.backup_run'),
  '/(nucleus)/settings/export ?/delete': tool('kernel.export_delete'),
  '/(nucleus)/settings/export ?/start': tool('kernel.export_company'),
  // Company import (X4): the archive in parts (the same start as kernel.import_company_start), the people map, the run.
  '/api/imports POST': tool('kernel.import_company_start'),
  '/(nucleus)/settings/export ?/importAssign': tool('kernel.import_company_assign'),
  '/(nucleus)/settings/export ?/importRun': tool('kernel.import_company_run'),
  '/(nucleus)/settings/backups ?/save': human(BACKUP_STORAGE),
  '/(nucleus)/settings/backups ?/test': human(BACKUP_STORAGE),
  '/(nucleus)/settings/backups/restore/[snapshot] ?/restore': human(RESTORE),
  '/(nucleus)/settings/encryption ?/connect': human(ENCRYPTION),
  '/(nucleus)/settings/encryption ?/recovery': human(ENCRYPTION),
  '/(nucleus)/settings/encryption ?/encrypt': human(ENCRYPTION),
  '/(nucleus)/settings/drive-storage ?/copy': tool('drive.storage_migrate_start'),
  '/(nucleus)/settings/drive-storage ?/save': tool('drive.storage_set_s3'),
  '/(nucleus)/settings/drive-storage ?/test': tool('drive.storage_test'),
  '/(nucleus)/settings/company ?/recropLogo': tool('settings.logo_recrop'),
  '/(nucleus)/settings/company ?/removeLogo': tool('settings.logo_remove'),
  '/(nucleus)/settings/company ?/saveName': tool('settings.update'),
  // Make a wish's sharing card in Settings → Company (the contribute.share-settings embed).
  '/(nucleus)/_embed/contribute/share-settings ?/setSharing': human(CONSENT_HUB),
  '/(nucleus)/settings/company ?/uploadLogo': tool('settings.logo_set'),
  '/(nucleus)/settings/domains ?/addHost': tool('domains.set_target'),
  '/(nucleus)/settings/domains ?/recheck': tool('domains.recheck'),
  '/(nucleus)/settings/domains ?/remove': tool('domains.remove'),
  '/(nucleus)/settings/domains ?/retryCertificate': tool('domains.retry_certificate'),
  '/(nucleus)/settings/domains ?/setHttpsOnly': tool('domains.set_https_only'),
  '/(nucleus)/settings/domains ?/setTarget': tool('domains.set_target'),
  '/(nucleus)/settings/domains ?/useHosted': tool('domains.use_hosted_address'),
  '/(nucleus)/settings/llm ?/saveLlmConfig': human(PROVIDER_SECRET),
  '/(nucleus)/settings/llm ?/setAiMonthlyLimit': tool('settings.ai_monthly_limit_set'),
  '/(nucleus)/settings/llm ?/setAiReplyBudget': tool('settings.ai_reply_budget_set'),
  '/(nucleus)/settings/llm ?/setEigenInference': tool('settings.update'),
  '/(nucleus)/settings/llm ?/setMemberAiCap': tool('settings.member_ai_cap_set'),
  '/(nucleus)/settings/llm ?/setSlot': tool('settings.update'),
  '/(nucleus)/settings/llm ?/setTtsVoice': tool('settings.update'),
  '/(nucleus)/settings/modules ?/acceptSharing': tool('modules.accept_sharing'),
  '/(nucleus)/settings/modules ?/deploy': tool('modules.deploy'),
  '/(nucleus)/settings/modules ?/remove': tool('modules.remove'),
  '/(nucleus)/settings/modules ?/secretSet': tool('modules.secret_set'),
  '/(nucleus)/settings/modules ?/importFile': tool('modules.import'),
  '/(nucleus)/settings/modules ?/storeAdd': tool('modules.store_add'),
  '/(nucleus)/settings/modules ?/storeDetail': tool('modules.store_get'),
  '/(nucleus)/settings/modules ?/storeInstall': tool('modules.store_install'),
  '/(nucleus)/settings/modules ?/storeWithdraw': tool('modules.store_withdraw'),
  '/(nucleus)/settings/modules ?/activate': tool('kernel.module_activate'),
  '/(nucleus)/settings/modules ?/deactivate': tool('kernel.module_deactivate'),
  '/(nucleus)/settings/modules ?/checkVersions': tool('kernel.module_release_available'),
  '/(nucleus)/settings/modules ?/install': tool('kernel.module_release_install'),
  '/(nucleus)/settings/modules ?/goBack': tool('kernel.module_release_rollback'),
  '/(nucleus)/settings/modules ?/deleteData': tool('kernel.module_data_delete'),
  // The Business ledger module's archive pages: each action is a client of its archive.* tool (the archive is the core's).
  '/(nucleus)/m/business-ledger/archive ?/put': tool('archive.put'),
  '/(nucleus)/m/business-ledger/archive ?/hold': tool('archive.hold'),
  '/(nucleus)/m/business-ledger/archive ?/release': tool('archive.release'),
  '/(nucleus)/m/business-ledger/archive ?/settings': tool('archive.set_settings'),
  '/(nucleus)/m/business-ledger/archive/[id] ?/amend': tool('archive.amend'),
  '/(nucleus)/m/business-ledger/archive/[id] ?/void': tool('archive.void'),
  '/(nucleus)/m/business-ledger/archive ?/verify': tool('archive.verify'),
  // Its invoices: each action is a client of its invoices.* tool.
  '/(nucleus)/m/business-ledger/invoices ?/receive': tool('invoices.receive'),
  '/(nucleus)/m/business-ledger/invoices/new ?/create': tool('invoices.draft_create'),
  '/(nucleus)/m/business-ledger/invoices/settings ?/save': tool('invoices.settings_set'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/save': tool('invoices.draft_update'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/finish': tool('invoices.finalize'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/saveRecord': tool('invoices.record_update'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/record': tool('invoices.record'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/discard': tool('invoices.discard'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/cancel': tool('invoices.cancel'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/suggest': tool('invoices.suggest'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/pay': tool('invoices.payment_add'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/unpay': tool('invoices.payment_reverse'),
  '/(nucleus)/m/business-ledger/invoices/[id] ?/filed': tool('invoices.set_filed'),
  '/(nucleus)/settings/browser ?/signOut': tool('browser.sign_out'),
  '/(nucleus)/settings/secrets ?/add': tool('settings.secret_add'),
  '/(nucleus)/settings/secrets ?/remove': tool('settings.secret_delete'),
  '/(nucleus)/settings/secrets ?/reveal': tool('settings.secret_reveal'),
  '/(nucleus)/settings/secrets ?/share': tool('settings.secret_share'),
  '/(nucleus)/settings/secrets ?/update': tool('settings.secret_update'),
  '/(nucleus)/settings/security ?/accept': tool('security.accept'),
  '/(nucleus)/settings/security ?/check': tool('security.check_now'),
  '/(nucleus)/settings/security ?/undoAccept': tool('security.undo_accept'),
  '/(nucleus)/settings/sign-in-apps ?/clear': tool('settings.oauth_app_clear'),
  '/(nucleus)/settings/sign-in-apps ?/save': tool('settings.oauth_app_set'),
  '/(nucleus)/settings/skills ?/create': tool('skills.create'),
  '/(nucleus)/settings/skills ?/enable': tool('skills.set_enabled'),
  '/(nucleus)/settings/skills ?/restore': tool('skills.restore'),
  '/(nucleus)/settings/skills ?/import': tool('skills.import'),
  '/(nucleus)/settings/skills ?/remove': tool('skills.delete'),
  '/(nucleus)/settings/skills ?/share': tool('skills.share'),
  '/(nucleus)/settings/skills ?/update': tool('skills.update'),
  '/(nucleus)/settings/updates ?/update': tool('kernel.release_install'),
  '/api/approvals/[id] POST': tool('kernel.approvals_decide'),
  '/api/approvals/mode PUT': human(APPROVAL_MODE),
  '/api/settings/notifications PUT': tool('notifications.settings_set'),
  '/api/notifications POST': tool('notifications.mark_read'),
  '/api/recap/settings PUT': tool('recap.settings_set'),
  '/api/activity POST': noEffect('A read: the person’s own model-call log and spend.'),
  '/api/keys POST': human(API_KEYS),
  '/api/keys/[id] DELETE': human(API_KEYS),
  '/api/keys/[id] PATCH': human(API_KEYS),
  '/api/agents POST': human(INTEGRATION),
  '/api/agents/[id] DELETE': human(INTEGRATION),
  '/api/agents/[id] PATCH': human(INTEGRATION),
  '/api/agents/[id]/test POST': human(INTEGRATION),
  '/api/agents/callback/complete POST': transport(AGENT_CALLBACK),
  '/api/webhooks/inbound POST': transport(WEBHOOK),
  '/api/webhooks/inbound/manage POST': human(INTEGRATION),
  '/api/webhooks/inbound/manage/[id] DELETE': human(INTEGRATION),
  '/api/webhooks/inbound/manage/[id] PATCH': human(INTEGRATION),
  '/api/mcp DELETE': transport(MCP),
  '/api/mcp POST': transport(MCP),
  '/api/admin/consolidate POST': transport(CRON),
  '/api/admin/dispatch-reminders POST': transport(CRON),
  '/api/admin/reenrich POST': transport(CRON),
  '/api/admin/tick-job-queue POST': transport(CRON),
  '/api/log/error POST': transport(CLIENT_LOG),
  '/api/push/subscribe POST': transport(PUSH),
  '/api/push/test POST': tool('notifications.test'),
  '/api/push/unsubscribe POST': transport(PUSH),

  // ─── Onboarding ───────────────────────────────────────────────────────────
  '/api/onboarding/mail POST': human(PROVIDER_SECRET),
  '/api/onboarding/provider POST': human(PROVIDER_SECRET),
  '/api/onboarding/provider/models POST': human(PROVIDER_SECRET),
  '/api/onboarding/welcome POST': noEffect(VIEW_STATE),
  '/api/onboarding/member-welcome POST': noEffect(MEMBER_FIRST_RUN),

  // ─── Sign-in, sign-up, session ────────────────────────────────────────────
  '/api/session/sign-out POST': human(SIGN_IN),
  '/claim ?/default': human(SIGN_IN),
  '/invite ?/join': human(SIGN_IN),
  '/login ?/enterDemo': human(SIGN_IN),
  '/login ?/sendCode': human(SIGN_IN),
  '/login ?/verifyCode': human(SIGN_IN),
  '/owner-link ?/default': human(SIGN_IN),
  '/signup ?/sendCode': human(SIGN_IN),
  '/signup ?/verifyCode': human(SIGN_IN),

  // ─── Dev/e2e harness ──────────────────────────────────────────────────────
  '/api/e2e/graph-scale/spend/init POST': transport(E2E),
  '/api/e2e/graph-scale/spend/step POST': transport(E2E),
  '/api/e2e/harness/contribute-share POST': transport(E2E),
  '/api/e2e/harness/ensure-credentials POST': transport(E2E),
  '/api/e2e/harness/inbox POST': transport(E2E),
  '/api/e2e/harness/mail DELETE': transport(E2E),
  '/api/e2e/harness/mail POST': transport(E2E),
}

export type ParityKind = 'debt' | 'humanOnly' | 'noEffect' | 'tool' | 'transport'

export function parityKind(entry: UiParity): ParityKind {
  if ('tool' in entry) return 'tool'
  if ('debt' in entry) return 'debt'
  if ('humanOnly' in entry) return 'humanOnly'
  if ('transport' in entry) return 'transport'
  return 'noEffect'
}

/** src/lib/kernel/parity-debt.md, generated from the map (the spec keeps the file equal to this). */
export function debtSummaryMarkdown(map: Record<string, UiParity> = UI_PARITY): string {
  const entries = Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
  const counts: Record<ParityKind, number> = {
    debt: 0,
    humanOnly: 0,
    noEffect: 0,
    tool: 0,
    transport: 0,
  }
  const byModule = new Map<DebtModule, { key: string; note: string }[]>()
  for (const [key, entry] of entries) {
    counts[parityKind(entry)] += 1
    if ('debt' in entry) {
      const list = byModule.get(entry.debt) ?? []
      list.push({ key, note: entry.note })
      byModule.set(entry.debt, list)
    }
  }
  const modules = [...byModule.entries()].sort(
    ([a, x], [b, y]) => y.length - x.length || a.localeCompare(b),
  )
  const lines = [
    '# Parity debt: UI-only actions that must become registry actions',
    '',
    '<!-- Generated from src/lib/kernel/ui-parity.ts by src/lib/kernel/ui-parity.spec.ts. Do not edit by hand:',
    '     change the map, then run `npx vitest run src/lib/kernel/ui-parity.spec.ts -u`. -->',
    '',
    'Registry-first (plan/phase-company-brain.md §1, CB4): everything clickable is a kernel registry',
    'action first, so the `ee` CLI, MCP and the agent get it too. Every mutating entry point of the app',
    '(form actions, POST/PUT/PATCH/DELETE handlers) is mapped in `src/lib/kernel/ui-parity.ts`; the gate',
    'fails on an unmapped one, and the debt below can only shrink (`DEBT_CEILING`). Each stage-3',
    'milestone (CB8–CB13) clears its module’s section.',
    '',
    `Mutating entry points: **${entries.length}** — tool ${counts.tool}, human-only ${counts.humanOnly}, ` +
      `transport ${counts.transport}, no effect ${counts.noEffect}, **debt ${counts.debt}**.`,
    '',
    '| Module | Debt |',
    '|---|---|',
    ...modules.map(([module, list]) => `| ${module} | ${list.length} |`),
    '',
  ]
  for (const [module, list] of modules) {
    lines.push(`## ${module} (${list.length})`, '')
    for (const { key, note } of list) lines.push(`- \`${key}\` — ${note}`)
    lines.push('')
  }
  return lines.join('\n')
}
