# Wishes round 4 — 2026-12-03 (night) — os.cerberusblue.com + ee-one boards

Owner: "check both MCPs … if the contributions were all integrated" → "Yeah, then fix them and also … don't expose the shipped contributions by default … You can add that to the list of contributions as well."

Base: main `d50b3581` (v0.5.59 + incident docs). Sources: every `requested` wish filed after round 3 (wishes-2026-12-03.md shipped in v0.5.56): 10 on os.cerberusblue.com, 7 on ee-one, plus the owner's new wish (board defaults).

## Workstreams (one subagent each, own worktree, disjoint files)

| # | Stream | Wishes | Translates (Paraglide, en + de) |
|---|---|---|---|
| S1 | Drive UI | 730c7a46 mobile: horizontally scrollable table with the file name visible, header/title fixed, a horizontal swipe scrolls the table and only opens the sidebar when there's nothing left to scroll; a8561995 "Sort loose files" in royal blue; bb02dfb3 Drive takes 10 s to appear (measure on the 12-03 constant-read listings, fix what's still slow) | `modules/drive/**` (except the upload tray/manager), `src/lib/components/drive/**`, `src/routes/(nucleus)/drive/**` |
| S2 | Drive uploads | a85fa3a4 folder upload sometimes drops files; 2f1f8623 "107 items weren't uploaded"; 6e912c6d large CAD files: stream uploads to disk (incident plan step 6, reverses the 12-03 `formData()` decision, announced) + server-side upload cap → 429 with Retry-After that the upload manager honours (step 7) | `src/lib/drive/upload-*`, the upload tray component, upload routes |
| S3 | Shell, navigation, settings, brand | d432ec2c AI Co-workers out of the main nav, listed as "AI Co-workers" inside Company; 86953958 remove "Company brain" from Settings (the Ask-bar icon is the entry); 8a2ddc1d Brand out of Settings → under Company; 52436cb1 delete brand material | app shell + sidebar (`app-shell.svelte`, `home-settings-menu.svelte`, nav), `src/routes/(nucleus)/settings/**`, `src/routes/settings/**`, `src/lib/components/settings/**`, `src/lib/components/page/**`, `modules/brand/**`, `src/routes/(nucleus)/brand/**`, `modules/coworkers/**`, `src/routes/(nucleus)/coworkers/**` |
| S4 | Brain, messages, reminders | f05239eb Company Brain page can't scroll; 0c009f9c unread badge (app badge + push) clears on every device once read anywhere; 562a9a75 one "Done" ends the reminder and clears all its stacked notifications | `modules/messages/**`, `src/routes/(nucleus)/messages/**`, `src/lib/components/assistant/**`, `src/lib/components/memory/**`, `src/routes/(nucleus)/assistant/**`, `src/routes/(nucleus)/m/memory/**`, `src/routes/timeline/**`, `notification-bell.svelte`, top-level `capture-*`, `chat-*`, `memory-*`, `tell-the-brain*.svelte` |
| S5 | Recap, dashboard, calls, calendar | b91e73fa the daily recap works on its own (no chat-gateway): a short daily summary delivered as a notification (bell + push), on by default per member, switchable | `src/lib/components/dashboard/**`, dashboard route, `dashboard-questions-card.svelte`, `modules/calls/**`, `src/routes/(nucleus)/calls/**`, `modules/calendar/**`, `src/routes/book/**` |
| S6 | Email, contribute, contacts, website | bbbecbe6 managed mail refuses mail ("Tenant not associated with resources … identity/o.yan@cerberusblue.com"): root-cause in code; any AWS-side change is reported, not made; **new owner wish:** every list of wishes (MCP/CLI `contribute.list`, the /contribute board, the hub's All installs) shows requested + in progress by default; shipped and declined only load when asked for (a Shipped tab loads on demand) | `modules/email/**`, `src/lib/components/email/**`, `src/routes/mail/**`, `src/routes/(nucleus)/m/email/**`, `modules/contribute/**`, `src/routes/(nucleus)/contribute/**`, `modules/contacts/**`, `modules/website/**`, `src/routes/(nucleus)/m/website/**`, `modules/traces/**`, `src/lib/components/domains/**`, `modules/domains/**` |
| S7 | Translation sweep (rest) | 42cd9784 (with S1–S6): everything not owned above | `src/lib/components/ui/**`, the remaining top-level `src/lib/components/*.svelte`, auth and first-run pages (`login`, `signup`, `join`, `invite`, `claim`, `welcome`, `owner-link`, `s`, `+error.svelte`), `src/routes/(nucleus)/m/[moduleId]/**`, `modules/repos/**`, `modules/module-hub/**` |

## Translation rules (all streams)
- Paraglide JS v2 is already set up (`project.inlang`, `messages/{en,de}.json`, `$lib/paraglide/messages`). Every person-visible string in the files you own goes through `m.<key>()`. English is the base; German uses informal "du", the way the owner writes.
- Keys start with your area prefix (`drive_`, `upload_`, `nav_`/`settings_`/`brand_`, `messages_`/`brain_`/`reminders_`, `recap_`/`dashboard_`/`calls_`/`calendar_`, `email_`/`contribute_`/`contacts_`/`website_`, `ui_`/`auth_`). Add keys at the end of both JSON files; never reorder or reformat existing keys (the orchestrator merges the JSON files by key).
- Server-side sentences that tools return stay English this round (logged as a follow-up).

## Decisions (owner may veto)
- Brand moves under Company (company identity, next to Members, Org chart, AI Co-workers), not back into the sidebar: d432ec2c asks for fewer top-level entries.
- The recap goes through the notifications module (bell + push), not email or chat-gateway.
- Uploads stream to disk; the 12-03 `formData()` choice is reversed because of the 12-03 incident.
- LLM wiki (bb2e7b3f): already built (brain wiki W0–W5, in v0.5.58/0.5.59). Marked shipped after checking it runs on ee-one; the W6 benchmark is still blocked on a model key.
- Hub 41ad3156 (light mode) shipped in `f9bb6573`; only the hub mirror is stale.
- Not this round: c05c3a40 (plugins core) and df14e05a (calendar sync) stay in progress.
