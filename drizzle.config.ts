import { defineConfig } from 'drizzle-kit'
import 'dotenv/config'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')

export default defineConfig({
  // The core's tables. Official modules that left for their own repos (modules.lock.json;
  // plan/phase-module-repos.md R4) own their tables: their definitions ship in their repos, and
  // drizzle-kit leaves them alone (never proposes to drop them as unknown). Recap's 0234 tables
  // (recap_*) are adopted into mod_recap; the others were made in the company schema by core
  // migrations before module schemas existed and are reached through ctx.data.companyTables():
  // contribute-hub (0137 hub_installs, hub_contributions, hub_seen_signatures, hub_request_counts),
  // module-hub (0180 hub_modules, hub_module_versions, hub_module_runs), traces (0201 trace_*),
  // trace-hub (0202 hub_trace_*), repos (0134/0161 repo_source*), connect-hub (0268 connect_hub_*),
  // contribute (0121/0136 contributions, contribution_votes, contribute_*), calls (0122… call, call_*),
  // calendar (0138… calendar_*), contacts (0124… contacts, contact_*), co-workers (0170… its runs,
  // rhythms and event tables; coworker_profile and the org chart stay the core's), drive (0109…
  // drive_*, sheet_live_*), brand (brand_*). Messages' and the website's tables are still defined in
  // the core's schema (messages.schema.ts, website*.schema.ts), the same definitions as their repos'.
  schema: ['./src/lib/server/db/schema.ts'],
  tablesFilter: [
    '!recap_*',
    '!hub_installs',
    '!hub_contributions',
    '!hub_seen_signatures',
    '!hub_request_counts',
    '!hub_modules',
    '!hub_module_versions',
    '!hub_module_runs',
    '!trace_share_settings',
    '!trace_export_cursor',
    '!trace_batch',
    '!trace_value_verdict',
    '!hub_trace_*',
    '!repo_source_tokens',
    '!repo_sources',
    '!repo_source_files',
    '!connect_hub_*',
    '!contributions',
    '!contribution_votes',
    '!contribute_*',
    '!call',
    '!call_*',
    '!calendar_*',
    '!contacts',
    '!contact_*',
    '!coworker_event_*',
    '!coworker_rhythm',
    '!coworker_run',
    '!coworker_run_notice',
    '!drive_*',
    '!sheet_live_*',
    '!brand_*',
  ],
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL },
  verbose: true,
  strict: true,
})
