# Prepared for the NEXT release — not applied

Files here are **not** migrations yet: `scripts/migrate.mjs` reads only `drizzle/NNNN_*.sql`, so nothing
in this folder runs. Each one ships in the release **after** its expand step, per AGENTS.md
(expand/contract): move it to `drizzle/NNNN_<name>.sql` with the next free number, add the journal
entry, and do the code changes its header lists in the same commit.

| File | Expand step (already shipped) | What it contracts |
|---|---|---|
| `recap_adoption_contract.sql` | adoption of recap's 0234 tables into `mod_recap` + `memberRemoved` hook (2026-12-11) | drops the FKs to `"user"` and the compatibility views; moves the downgrade floor |
| `repos_adoption_contract.sql` | adoption of repos' 0134/0161 tables into `mod_repos` (2026-12-11) | drops the compatibility views (first moves the Drive header's repo count off `public.repo_sources`); moves the downgrade floor |
| `contacts_adoption_contract.sql` | adoption of contacts' 0124/0139/0145/0150 tables into `mod_contacts` + `memberRemoved` hook (contacts on the SDK) | drops the FKs to `"user"` and the compatibility views (keeps `contact_shares.group_id` → `member_group` until a group hook exists); moves the downgrade floor |
| `traces_adoption_contract.sql` | adoption of traces' 0201/0204 tables into `mod_traces` (2026-12-11; no FK to `"user"`, so no hook) | drops the compatibility views; moves the downgrade floor |
| `contribute_adoption_contract.sql` | adoption of contribute's 0121/0136 tables into `mod_contribute` (2026-12-11; no FK to `"user"`, no hook needed) | drops the compatibility views; moves the downgrade floor |
| `messages_adoption_contract.sql` | adoption of messages' 0108/0111/0205/0208 tables into `mod_messages` (messages on the SDK; no FK to `"user"`, no hook needed) | drops the compatibility views (first moves the core's remaining readers onto Messages' ports: access store, activity patterns, speech samples, export rules, the co-workers' schema); moves the downgrade floor |
