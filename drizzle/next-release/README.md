# Prepared for the NEXT release — not applied

Files here are **not** migrations yet: `scripts/migrate.mjs` reads only `drizzle/NNNN_*.sql`, so nothing
in this folder runs. Each one ships in the release **after** its expand step, per AGENTS.md
(expand/contract): move it to `drizzle/NNNN_<name>.sql` with the next free number, add the journal
entry, and do the code changes its header lists in the same commit.

| File | Expand step (already shipped) | What it contracts |
|---|---|---|
| `recap_adoption_contract.sql` | adoption of recap's 0234 tables into `mod_recap` + `memberRemoved` hook (2026-12-11) | drops the FKs to `"user"` and the compatibility views; moves the downgrade floor |
| `repos_adoption_contract.sql` | adoption of repos' 0134/0161 tables into `mod_repos` (2026-12-11) | drops the compatibility views (first moves the Drive header's repo count off `public.repo_sources`); moves the downgrade floor |
