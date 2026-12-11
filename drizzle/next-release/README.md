# Prepared for the NEXT release — not applied

Files here are **not** migrations yet: `scripts/migrate.mjs` reads only `drizzle/NNNN_*.sql`, so nothing
in this folder runs. Each one ships in the release **after** its expand step, per AGENTS.md
(expand/contract): move it to `drizzle/NNNN_<name>.sql` with the next free number, add the journal
entry, and do the code changes its header lists in the same commit.

| File | Expand step (already shipped) | What it contracts |
|---|---|---|
| `recap_adoption_contract.sql` | adoption of recap's 0234 tables into `mod_recap` + `memberRemoved` hook (2026-12-11) | drops the FKs to `"user"` and the compatibility views; moves the downgrade floor |
| `repos_adoption_contract.sql` | adoption of repos' 0134/0161 tables into `mod_repos` (2026-12-11) | drops the compatibility views (the Drive header's repo count no longer reads `public.repo_sources`: it asks repos' port `repos.connected.enabledCount()`, so no view dependency is left); moves the downgrade floor |
| `contacts_adoption_contract.sql` | adoption of contacts' 0124/0139/0145/0150 tables into `mod_contacts` + `memberRemoved` hook (contacts on the SDK) | drops the FKs to `"user"` and the compatibility views (keeps `contact_shares.group_id` → `member_group` until a group hook exists); moves the downgrade floor |
| `traces_adoption_contract.sql` | adoption of traces' 0201/0204 tables into `mod_traces` (2026-12-11; no FK to `"user"`, so no hook) | drops the compatibility views; moves the downgrade floor |
| `contribute_adoption_contract.sql` | adoption of contribute's 0121/0136 tables into `mod_contribute` (2026-12-11; no FK to `"user"`, no hook needed) | drops the compatibility views; moves the downgrade floor |
| `calendar_adoption_contract.sql` | adoption of calendar's 0138/0140/0185/0212/0237/0252 tables into `mod_calendar` + `memberRemoved` hook (calendar on the SDK; no FK to `"user"`) | drops the compatibility views (first qualifies the export rules' `calendar_events` subqueries); keeps the FKs into Email's `mailboxes` / `inbox_messages`; moves the downgrade floor |
| `brand_adoption_contract.sql` | adoption of brand's 0076/0079/0080/0127/0153/0254 tables into `mod_brand` (brand on the SDK; no member hook: no brand table references `"user"`) | drops the compatibility views `public.brand_*`; moves the downgrade floor |
| `website_adoption_contract.sql` | adoption of website's 0072/0085/0093/0095 tables into `mod_website` (website on the SDK; no FK to `"user"`, no hook) | drops the compatibility views (first moves assisted onboarding's `website_content` / `github_app_links` read off them); keeps `website_services.mail_key_id` → `user_api_key`; moves the downgrade floor |
| `messages_adoption_contract.sql` | adoption of messages' 0108/0111/0205/0208 tables into `mod_messages` (messages on the SDK; no FK to `"user"`, no hook needed) | drops the compatibility views (first moves the core's remaining readers onto Messages' ports: access store, activity patterns, speech samples, export rules, the co-workers' schema); moves the downgrade floor |
| `calls_adoption_contract.sql` | adoption of calls' 0122/0152/0157/0159/0169/0198/0271 tables into `mod_calls` + `memberRemoved` hook (the GDPR rename; calls on the SDK) | drops the compatibility views (no FK to `"user"`); moves the downgrade floor |
| `coworkers_adoption_contract.sql` | adoption of the co-workers' 0170/0173/0176/0177 tables (runs, rhythms, notices, event subscriptions/routes/observations) into `mod_coworkers` + `memberRemoved` hook (co-workers on the SDK; `coworker_profile`/`org_position*` stay core) | drops the FKs to `"user"` and the compatibility views (first moves the traces source reader onto `mod_coworkers.coworker_run`); keeps the FKs into Messages, Memory and `decision_log`; moves the downgrade floor |
