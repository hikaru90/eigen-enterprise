# Round 7 (2026-12-04): new wishes, owner decisions, streams

Owner: "get the new contributions from both machines through the MCP, plan, use subagents on low for the integration, commit, push, cut a release". Boards read via the `eigen` (ee-one) and `cerberusblue` MCPs.

## Owner decisions (this conversation)

- **No deploy this round:** tag and publish the release only; the owner installs from Settings → Updates on both boxes (kernel.release_install needs a signed-in person; the MCP keys run as no person).
- **Brain port (29a13de3):** the company export/import carries embeddings + graph with their embedding model id; import reuses them when the model matches, re-embeds only on mismatch.
- **Onboarding for users who enter an email (cerberus b9da619e):** not this repo — a website-repo problem (the visitor isn't told what to expect). Dropped from the round; board left as is.

## Board items

| board | id | wish | stream |
|---|---|---|---|
| ee-one | 76c66c6c | 500 on `/`: `dashboard.inbox` output `email.newest.0.from` is an object, schema expects string | R1 |
| ee-one | 8b82528d | dashboard in dark mode: black on black, white background | R2 |
| ee-one | f2b2174a | Company Brain on the dashboard above "Needs you" | R2 |
| ee-one | f62fc178 | "Questions" not reachable per person in Messages; optimise UX | R3 |
| ee-one | 29a13de3 | port ingested brain data without reindexing | R4 |
| cerberus | 84eb1492 | Cmd-K finds modules by their translated names | R5 |
| cerberus | b9da619e | onboarding with email | dropped (website repo) |

## Streams (worktrees under .claude/worktrees, subagents on low)

| Stream | Scope |
|---|---|
| R1 inbox-from | `src/lib/dashboard/inbox.ts`, `src/lib/server/dashboard/inbox.ts` (+ email source it reads): root-cause the object `from`, fix output or schema, regression spec |
| R2 dashboard-ui | `src/routes/(nucleus)/dashboard.svelte` (+ its spec): theme tokens for dark/light; Company Brain section above Needs you |
| R3 messages-questions | `src/routes/(nucleus)/messages/**`, questions UI: ask/see questions per person from a DM/person; registry parity |
| R4 brain-port | `src/lib/server/export/**`, import path, export-tools: vectors + graph with model id; reuse on import when model matches |
| R5 cmdk-i18n | `src/lib/shell/quick-search-sources.ts`, `src/lib/server/search/quick-search.ts`: match modules by translated labels |

Then: merge, fix integration, `npm run push -- origin main`, tag v0.5.63 (release gate), mark both boards (incl. the v0.5.62 items still in progress on cerberus — "kommt mit"/live once installed).
