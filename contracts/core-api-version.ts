/**
 * The core contract's own semver (plan/phase-upgrades.md R4), recorded in
 * `contracts/core-api.lock.json`. Additive releases may keep it; any removal
 * (a breaking change whose deprecation window ended) needs a major bump here —
 * `npm run contract:check` refuses one without it. Modules declare
 * `requires.core-api` against this version.
 */
// 1.3.0: main's 1.1.0 (ModuleEe source commits, SOURCE_PROBLEM) and support's 1.1.0/1.2.0 (/pub visitor surface,
// decide-time choices) were bumped in parallel; both are additive, so the merge is the next minor.
// 1.4.0: privacy mode — ctx.privacy / privacyOf(ctx).forViewer (contracts/sdk/official/directory.ts), additive.
// Not 1.2.0: the support release (tag v0.5.87, not on main yet) already shipped 1.2.0 and 1.3.0 with other
// additions, so a module requiring ^1.4.0 can only mean a core that has privacyOf. Merging support keeps 1.4.0+.
// 1.5.0: CRM groundwork (plan/phase-crm.md C0) — ctx.interactions (the interaction ledger), ctx.brainEntities
// (entities by domain / address), ctx.plan (planOf: what the hosting plan includes), event subscriptions for
// official modules (subscribe + deliverTestEvent), members.interactions_* and kernel.module_subscriptions; additive.
// 1.6.0: records UI in the official-module kit (plan/phase-crm.md C2) — RecordsTable, RecordsBoard, RecordsToolbar,
// RecordPage and their parts, editors, view model and filter/sort rules from $lib/components/records, re-exported by
// contracts/sdk/official/ui; additive (new kit exports and their message keys in the host surface).
// Also in 1.6.0 (unreleased, CRM C1 gaps): brainEntitiesOf(ctx).ensure (find or create an entity by identifiers;
// BrainEntityConflictError), interactionsOf(ctx).summaryOf (one aggregate per key over addresses and domains),
// interactions.summary takes `keys`, and the crm module's events (crm.record_created, crm.record_updated,
// crm.stage_changed, crm.list_entry_added) in the catalog; additive.
// 1.7.0: calls on the SDK (wishes 82d4a652, 69d2a3f1) — notificationsOf(ctx).notify (bell notices from a module,
// contracts/sdk/official/notifications.ts; table module_notices, migration 0288; inbox kind `module`) and the
// email.personal-mail port's ownMailbox + send (a module's mail from the person's mailbox, filed in Sent); additive.
// 1.8.0: SEO is a Pro feature (owner 2026-12-15) — PlanFeature gains 'seo' (planOf(ctx).includes / assertIncluded),
// settings.plan_get gains `seo`; additive. The SEO module requires ^1.8.0 so an older core never gets asked for it.
// 1.9.0: eigenEnterprise's DataForSEO account, paid from the credit (plan/phase-seo-modules.md §3.3, decision S8) —
// ctx.hosting.dataforseo (`hostedDataForSeoOf(ctx)`: available(), send(req), HostedDataForSeoRefusal codes,
// contracts/sdk/official/hosting.ts); settings.ai_credit_get gains optional aiUsedEur / dataUsedEur; additive. A module
// that uses it requires ^1.9.0.
// 1.10.0: CRM C5 (plan/phase-crm.md §6) — ctx.emailAudience (`emailAudienceOf(ctx)`: lists(), changedSince(listIds,
// cursor, limit); Email's contact lists and their people, read-only, contracts/sdk/official/email-audience.ts) and the
// contacts module's `contacts.sync` port types; additive. A module that reads the audience requires ^1.10.0.
// 1.11.0: support channels (plan/phase-support-channels.md) — ctx.aiReadiness (`aiReadinessOf(ctx).check(slots)` →
// { ready, problems }: whether the company's AI slots resolve without a model call, contracts/sdk/official/ai-readiness.ts);
// additive. The Support module requires ^1.11.0 to refuse switching on without a decision model.
// 1.12.0: module i18n on the server — the reader's language for a module's server-side text (readerLocale(event),
// toolLocale(ctx), personLocale(id), companyLocale(); contracts/sdk/official/reader-locale.ts) and the i18n scanner
// for module repos (contracts/sdk/i18n-scan, `check:i18n`); additive. A module that uses them requires ^1.12.0.
// 1.13.0: OAuthErrorCode gains `revoked` (contracts/sdk/official/oauth.ts) — the provider withdrew a stored grant
// (invalid_grant on refresh, the relay's grant_revoked), so a module offers connecting again instead of reporting a
// fault; it was `upstream` before. Additive for the union; a module that maps it requires ^1.13.0.
// 1.14.0: the business ledger is a Pro feature (owner 2026-12-21) — PlanFeature gains 'ledger' (planOf(ctx).includes /
// assertIncluded), settings.plan_get gains `ledger`; additive. The ledger module requires ^1.14.0.
// 1.15.0: the GoBD archive (plan/phase-business-ledger.md A1) — ctx.archive (`archiveOf(ctx)`: put, get, find, link; no
// delete or update verb, a module reads back only what it archived; put is Pro-gated, contracts/sdk/official/archive.ts)
// and the kernel's archive.* tools; additive. A module that archives requires ^1.15.0.
// 1.16.0: the kernel serves the UI kit (scripts/module-build/ui-kit.mjs) — a module bundle no longer carries Svelte, bits-ui and
// the SDK's UI components but reads the running core's, so a design change ships with the core alone; release.json gains
// `design` (a module's own values for the design tokens). The module build puts ^1.16.0 into module.json itself; additive.
// 1.17.0: on its own key a company names any model of its provider (owner 2026-12-22) — the co-workers' host gains
// coworkerChatModels() and refuseCoworkerChatModel(model), settings.ai_models lists the provider's models; additive. A
// module that uses them requires ^1.17.0.
// 1.18.0: invoices (sent and received) — the kernel's invoices.* tools; the ledger names gain 'invoices'; additive.
// 1.19.0: ctx.brandFonts.linkedFontFaceCss — a page that previews a brand style loads its fonts itself (the app no longer
// wears the brand style, owner 2026-12-22) — and NativeSelect in the UI kit; additive. A module that uses them requires ^1.19.0.
// 1.20.0: ModelPicker in the UI kit (the model combo box: search or type any name); additive. A module that uses it
// requires ^1.20.0.
// 1.21.0: the Business ledger module (owner 2026-12-22: its own module, not part of Company) — ctx.books (`booksOf(ctx)`: person,
// append, put, amend, void, read; only for the modules src/lib/server/books/service.ts names), a pick's `decisionId`, the shell icon `book-open-text`
// and kernel.module_data_list's `bookkeeping`; additive. The module requires ^1.21.0.
// 1.22.0: dates.parse (a date in plain language → the date); the UI kit's Input of type date / datetime-local is the app's
// date picker and NativeSelect opens the app's own menu — same props, so no module changes; additive.
// 1.23.0: kernel.release_status gains `plan` (the update a hosted server installs by itself, and when); additive.
// 1.24.0: the module store — modules.store_list, store_get, store_install, import, store_add, store_withdraw and
// secret_set, modules.list gains `origin`; contracts/module-hub-catalog.json for the hub; additive.
// 1.25.0: live pages (owner 2026-12-25) — ctx.live (`liveOf(ctx).changed()`) and liveDependency(id) for a page's load
// (contracts/sdk/official/live.ts): open pages read their data again when the module says something changed, over the
// tab's one web socket (/api/live); additive. A module that uses it requires ^1.25.0.
// 1.26.0: pictures in tool results — a top-level `image: { mime, dataB64 }` (ToolImage, contracts/sdk/official/tools.ts)
// reaches a connected assistant as a picture; additive. A module whose tools return one requires ^1.26.0.
// 1.27.0: proactive co-workers (owner 2026-12-30) — events approval.decided, email.shared_mail_received, tasks.overdue and
// browser.handed_back; the browser.* tools; assistant.conversation_search; memory.capture_thought gains `claimed_by`; the agent
// runtime's dispatch takes `mayRun` (a run's own tool limit, `limitsTools`); additive. coworkers 1.7.0 requires ^1.27.0.
// 1.28.0: members.get_my_cursor_sharing / set_my_cursor_sharing (a person's own switch for live cursors); additive.
// Also in 1.28.0 (unreleased): settings.secrets_list, secrets_people, secret_add, _reveal, _update, _share and _delete (kept passwords and keys; an agent
// passes the secret://… reference in a tool's secret field); isSensitiveField from the SDK's redact-for-log; additive.
// Also in 1.28.0 (unreleased): assistant.conversation_search covers everyone's chats and takes `whose`; conversation_get reads a
// colleague's chat (owner 2026-12-30: chats are open inside the company); additive.
// 1.29.0: skills (owner 2026-12-30) — skills.list, open, create, import, update, set_enabled, share and delete: how certain work is done, for the
// assistant and the AI co-workers; additive.
// Also in 1.29.0 (unreleased): what the co-workers learned stands in the same list (owner 2026-12-31) — skills.versions and skills.restore, skills.open
// takes `version`, a skill has learned, coworkersOnly, version and writtenBy; the agent runtime's learnedSkills and the dispatch
// option `about`; additive. coworkers 1.8.0 requires ^1.29.0.
export const CORE_API_VERSION = '1.29.0'
