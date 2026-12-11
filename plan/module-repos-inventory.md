# Module repos — inventory for waves 3–5

Research for `plan/phase-module-repos.md` (2026-12-11, base `5e3e74de`). Counts come from scripts over `modules/*/` (all `.ts/.js/.svelte`, specs included and marked †) and `src/` (no specs); nothing is estimated. Specifiers include `$app/*`, `$env/*` and relative paths that leave `modules/` (shown as `$src:<path>`), so per-module totals sit above the plan's §1 numbers, which counted `$lib/*` only.

**Headline numbers**

- 26 module directories, 548 distinct core specifiers imported, 0 cross-module imports (R5 already holds: every module↔module link goes through ports/embeds).
- 13 modules still import **68 specifiers / 286 exports of their own code that lives in the core** (`$lib/calls`, `$lib/drive`, `$lib/messages`, `$lib/coworkers`, `$lib/domains`, `$lib/contribute`, `$lib/traces`, `$lib/brand-theme`, …). That is the biggest single bucket after office and brain.
- 17 modules import their **own table definitions from the core** (`$lib/server/db/<id>.schema`): 22 schema files, 169 exports.
- 13 port type files in `src/lib/ports/` are core-owned types for module-provided ports.
- The 11-30 moves of Drive, Calls, Messages and co-workers are **finished** (progress 11-30 evening, `85899ec5`; co-workers entry above it). Their WIP branches (`worktree-agent-a7bf…`, `-a5f19…`, `-a98e…`, `-ae85…`) no longer exist locally. Nothing to resume; wave 5 starts from `main`.

## 1. Import map (summary)

Per-module totals. Full per-specifier tables with the named exports are in the appendix (§6).

| module | files | core specifiers | of which test-only | cross-module |
|---|---:|---:|---:|---:|
| assistant | 5 | 9 | 0 | 0 |
| brand | 247 | 68 | 4 | 0 |
| calendar | 111 | 61 | 4 | 0 |
| calls | 144 | 73 | 2 | 0 |
| chat-gateway | 12 | 10 | 3 | 0 |
| company-modules | 17 | 39 | 7 | 0 |
| connect-hub | 10 | 15 | 0 | 0 |
| contacts | 75 | 48 | 2 | 0 |
| contribute | 70 | 49 | 1 | 0 |
| contribute-hub | 13 | 10 | 0 | 0 |
| coworkers | 48 | 77 | 13 | 0 |
| demo | 18 | 12 | 0 | 0 |
| domains | 19 | 33 | 1 | 0 |
| drive | 209 | 149 | 14 | 0 |
| email | 238 | 70 | 8 | 0 |
| members | 3 | 17 | 1 | 0 |
| memory | 47 | 107 | 4 | 0 |
| messages | 124 | 85 | 4 | 0 |
| module-hub | 24 | 38 | 1 | 0 |
| orchestrator | 42 | 31 | 3 | 0 |
| recap | 20 | 22 | 0 | 0 |
| repos | 35 | 44 | 1 | 0 |
| search-console | 31 | 19 | 4 | 0 |
| trace-hub | 8 | 8 | 0 | 0 |
| traces | 26 | 28 | 0 | 0 |
| website | 119 | 91 | 5 | 0 |

Cross-module: no file in `modules/<a>/` imports `modules/<b>/` or `../<b>/` (checked by resolving every relative import). Module↔module data goes through ports (`$lib/ports/*` + `module-host/ports`) and embeds.

**Pilot (recap) — the full list, 22 specifiers:** `$lib/module-kit`-free; uses `kernel/{types,errors,events,cloudevents,modules}`, `module-host/context`, `ports/recap`, `paraglide/messages.js`, `dashboard/sections` (`dashboardSectionHref`), `server/db` + `db/context` (`AppDatabase`) + `db/recap.schema`, and **dynamic `import()`** of `server/auth/roles`, `server/db/auth-db`, `db/auth.schema`, `db/brain.schema`, `server/llm/{company-provider,llm-client,output-language}`, `server/members/{db-store,language-db}`, `server/push/person` (all in `live.ts`). Those dynamic imports are the host wiring that stream A turns into injected SDK services.

## 2. SDK concern groups

`specs` = distinct specifiers, `exports` = distinct named exports used (namespace/default count as one). Call: **(a)** SDK interface the host injects, **(b)** pure helper copied into the SDK, **(c)** registry tool via the generated core-api client, **(d)** belongs in the core / back in the module (not SDK).

| group | specs | exports | modules | call | why |
|---|---:|---:|---|---|---|
| types / context / manifest (`module-kit/types`, `kernel/{types,modules,registry,wiring,ui-slots,manifest-schema,admin-tools}`, `module-host/{context,migrations,mount-table,source}`, `kernel/module-host/*`, `contracts/*`, `module-hub/contract`) | 27 | 88 | 26 (all) | (a)+(b) | Types are pure (`sdk/types`); `OfficialModuleContext` is the injected root. `kernel/module-host/*` and `module-hub/*` are used only by company-modules and module-hub — host internals, keep out of the SDK. |
| tool & errors (`kernel/errors`, `engines/tool-error`, `errors/agent-report`, `server/errors/report`, `server/http/*`, `csrf`, `datetime`, `observability`) | 9 | 22 | 23 | (b) + (a) | `KernelError` and its codes must be one class across bundles → SDK owns it (core re-exports). `reportError` becomes an injected logger. |
| events / jobs / lifecycle (`kernel/{events,cloudevents,event-catalog}`, `server/activity/*`, `job-queue/*`, `plugins/background`, `shutdown`, `boot`, `scheduled-tasks/*`) | 16 | 31 | 22 | (a) | `emitKernelEvent`, `moduleSource`, job enqueue and module ticks are host services. `server/boot` (15 modules) is a back door to the live app — replace each use with a context field. |
| data / db (`server/db`, `db/{context,schema,auth-db,execute-rows,pool-gate,tenant-context}`, `kernel/db-stores`, `kernel/module-host/db-stores`, `module-db*`, `crypto/*`) | 21 | 57 | 23 | (a) | The module gets its role-scoped drizzle handle from the context (`AppDatabase` type in SDK). `db/schema`, `auth-db` and core-table reads are R4 violations → (c). Envelope crypto → injected `seal/open`. |
| module schema (`server/db/<id>.schema` for brand, calendar, calls, connect-hub, contacts, contribute, coworkers(+events), drive, sheet-live, email×4, messages, module-hub, owlery, recap, repos, traces, website(+services)) | 22 | 169 | 17 | (d) → module | R4: the file moves into the module with its migrations. Core-table schemas they also import (`auth`, `brain`, `inbox`, `team`, `company-graph`, `gateway`, `github`, `mail-fake`) → (c) read tools. |
| i18n (`paraglide/*`, `llm/output-language`, `llm/user-language`, `members/language*`) | 7 | 13 | 18 | (a)+(d) | Modules call `m.<key>` from the **core** catalog. Each module needs its own catalog compiled in its repo; the SDK supplies the runtime locale (`getLocale`) and the member/company language. |
| llm gateway (`server/llm/*` 17, `ontology/llm-json`, `memory/llm-json-content`, `ai-usage/tasks`) | 19 | 43 | 16 | (a) | Must stay behind the gateway (AGENTS.md). One injected `llm` service (chat, json, vision, stt, embedding, web search) with the AI-usage task id; JSON parse helpers (b). |
| decisions (Jev) (`server/decisions/{decide,kind,live,store}`) | 4 | 13 | 9 | (a) | Injected `decide(kind, input)`; decision kinds register through the manifest (`modules/decision-kinds.ts` already exists). |
| auth / principals / members (`kernel/principals`, `server/auth/*` 10, `server/access/*`, `server/members/*` 15, `members/former-member`, `profile/*`, `kernel/principal-scope`, `demo/guest-access*`, `api-keys`) | 31 | 83 | 23 | (a)+(c) | `Principal` types + `requireRole/capability` checks are SDK (pure on the principal). Member lookups (`db-store`, `account-of`, names, timezone) → `members.*` read tools or an injected directory. |
| approvals (`kernel/approvals`) | 1 | 4 | 6 | (a) | `requestApproval`/gated tool flag — host service. |
| oauth (`server/oauth/*`) | 10 | 32 | 3 (calendar, connect-hub, search-console) | (a) | Token store + providers + seal are host-held secrets: SDK `oauth.connection(provider, scopes)`. |
| ports / embeds (`ports/*` 10 files, `module-host/ports`) | 11 | 68 | 13 | (b) + move | `getPort/providePort/onPortChange` → SDK runtime (a). Port **types** move to the providing module's published port package or SDK `ports/` (R5). |
| ui kit (`components/ui/*` 21, `components/page/*`, `error-notice`, `user-avatar`, `keys/enter-sends`, `table/*`, `shell/*`, `gestures/*`, `utils.js`, `$app/*`) | 43 | 57 | 15 | (b) | `eigen-sdk/ui` (R6). `$app/*` stays a peer (SvelteKit in the island host — 2d bridge). `shell/title`(13 modules) and `shell/area-nav` are small helpers. |
| feature UI owned by core (`components/domains/*` 5, `components/email/copy-button`, `event-form/*`, `github-app-connect`, `app-card`, `add-app-dialog`, `app-status-dot`, `brain-note`) | 13 | 14 | 5 (calendar, calls, domains, email, website) | (d) | Module-specific components parked in the core: move to their module (domains, calendar) or expose as an embed (brain-note, github connect). |
| module code still in core `$lib` (`calls/*` 11, `drive/*` 14, `messages/*` 8, `coworkers/*` 11, `domains/*` 6, `contribute/*` 4, `traces/*` 3, `brand-theme/*` 6, `server/brand-theme/*`, `server/traces/*`, `server/module-hub/http`, `dashboard/sections`) | 68 | 286 | 13 | (d) → module, or (b) | Each is either the module's own client code (move back) or a shared wire format (`traces/payload`, `contribute/contract`, `calls/wire`, `domains/hostname`) → SDK pure or providing module's port package. |
| drive files (`server/drive-files/*`, `drive-view`, `files/signature`) | 9 | 28 | 3 (brand, drive, messages) | (a) / (d) | Blob storage is host infra (`storage` behind `drive.side-files`); brand + messages should reach it only via the Drive port. Drive itself needs an injected blob store. |
| office (`office/*`: xlsx 42, pdf 8, ooxml, viewers) | 52 | 145 | 3 (drive 49 specs, brand, repos) | (d) → drive, or (b) | Pure document code used almost only by Drive: move it into Drive's repo; brand/repos get it through Drive tools (`drive.*` already covers pdf/xlsx). `office/kinds` is a tiny pure helper (b). |
| brain / memory (`server/brain/*` 25, `server/memory/*` 47, `capture`, `consolidation`, `grounding`, `graph`, `text-files`, `tasks/closures`, `overview`, `qa`, `memory/*`) | 80 | 168 | 11 | (c), memory → (d) | 70 % of it is the memory module's. Other modules only need intake (`brain/intake/port`+`types`: 5 modules) and wiki/graph reads → SDK `brain.intake` (a) + `brain.*` tools (c). |
| agent runtime (`kernel/{agent*,engine,playbook,gateway}`, `server/{agent,agents,agent-runs,assistant,mcp}`, `src/cli`) | 20 | 49 | 6 (assistant, chat-gateway, company-modules, coworkers, memory, orchestrator) | (d) / (a) | Agent runtime is core. Only coworkers needs it as a module → keep `runtime-host` as an injected service. |
| presence / push / voice (`presence/*`, `pwa/*`, `voice/*`, `server/{presence,push,images,settings}`) | 18 | 35 | 8 | (a) UI + (b) | `push.person` (4) and `voice-dictation` (4) are host services/UI kit; presence components join the UI kit. |
| mail (`server/mail*`) | 6 | 13 | 4 (calendar, calls, contacts, email) | (c)/ports | Email is core; others reach it via `email.personal-mail` port or `email.*` tools. |
| ee / substrate / infra (`server/ee/*`, `server/domains/*`, `github/*` 7, `gitstore/*`, `web/*`, `browser/*`, `env/private-env`, `fleet`, `onboarding/*`, `company/*`, `connect/hub-auth`, `org/*`, `website/owner-run`, `kernel/vcs`, `app-version`, `$env/*`) | 41 | 113 | 16 | (a)/(c) | `ee/client` (4) and `env/private-env` (8) are host config → injected `substrate` + `env` (named keys only). GitHub client is shared by repos/website/module-hub → SDK service or a `github` module port. |
| test kernel (`test/*`, `kernel/module-host/testing/*`, `*memory-store`, `office/xlsx/test-utils`, fixtures) | 19 | 40 | 9 | (b) | `eigen-sdk/test-kernel`; memory stores are the in-memory doubles modules test against. |

## 3. Reverse couplings (core → module)

Columns: **core imports** = non-spec `src/` files importing `modules/<id>`; **id literal** = `src/` files containing the quoted id (`'calendar'`; generic words like `memory`, `email`, `messages`, `assistant` over-count); **schema / port / `$lib/<id>`** = core-owned files named after it; **keys** = `messages/en.json` keys used by this module only (no `src/` use) / used by this module and the core too. Catalog total: 7,198 keys.

| module | core imports | id literal | schema in core | port types in core | core `$lib` dirs | keys only-module / shared | notable core files |
|---|---:|---:|---|---|---|---|---|
| assistant | 1 | 46 | – | – | server/assistant | 0 / 0 | `routes/(nucleus)/+layout.server.ts` imports it; chat UI in `components/assistant` |
| brand | 0 | 7 | brand | – | brand-theme, server/brand-theme | 390 / 5 | `shell/nav.ts`, `shell/company-nav.ts`, `kernel/ui-parity.ts` |
| calendar | 0 | 9 | calendar | calendar | server/calendar | 247 / 0 | `dashboard/sections.ts`, `server/calendar/mail-scan-hook.ts`, `server/dashboard/inbox.ts`, `job-queue/tick.ts` |
| calls | 0 | 17 | calls | calls | calls (11 files used) | 276 / 0 | `module-kit/shims/bridges/{call-presence,live-calls}`, `domains/host-status`, `dashboard/{inbox,sections}` |
| chat-gateway | 0 | 5 | – | chat-gateway | – | 0 / 0 | `kernel/gateway.ts`, `plugins/routes.ts`, `shell/module-copy.ts` |
| company-modules | 0 | 2 | – | – | – | 0 / 0 | `shell/module-name.ts` |
| connect-hub | 9 | 0 | connect-hub | – | – | 0 / 0 | `server/connect/hub-{auth,route}`, `job-queue/connect-hub-tick`, `api/hub/connect/*` |
| contacts | 0 | 7 | contacts | – | – | 275 / 16 | `server/search/quick-search.ts`, email list page |
| contribute | 0 | 8 | contribute | contribute | contribute | 121 / 3 | `job-queue/contribute-share-tick`, `routes/(nucleus)/contribute` |
| contribute-hub | 10 | 0 | (contribute) | contribute-hub | – | 0 / 0 | `server/connect/*`, `server/module-hub/http`, `server/traces/{contribute-hub,hub-route}` |
| coworkers | 1 | 10 | coworkers, coworker-events | coworkers | coworkers, server/coworkers | 8 / 4 | `server/plan/gate.ts`, `components/settings/plan-card.svelte`, `dashboard/*`, `job-queue/tick.ts` |
| demo | 0 | 3 | – | – | server/demo | 0 / 0 | `server/demo/guest-access.ts`, `auth.schema.ts` |
| domains | 0 | 6 | – | – | domains, server/domains, components/domains | 10 / 0 | email setup/webhook pages, `shell/settings-nav.ts` |
| drive | 0 | 19 | drive, sheet-live | drive | drive (14), office (52), server/drive-files | 442 / 8 | `dashboard/*`, `memory/brain-overview.ts`, `cli/brain-tool.ts` |
| email *(core)* | 100 | 63 | email×4, owlery, mail-fake | email | server/mail, components/email | – | `hooks.server.ts`, 30+ `server/mail/*` — consistent with email moving into core |
| members | 0 | 6 | – | – | members, server/members | 0 / 0 | `server/access/index.ts`, `brain/intake/*` |
| memory | 6 | 61 | (brain) | – | memory, server/memory, server/brain | 0 / 0 | `brain/intake/tick.ts`, `routes/(nucleus)/m/memory/*`, `api/chat/+server.ts` |
| messages | 1 | 26 | messages | messages | messages (8) | 86 / 0 | `drive/{api,sections}.ts`, `components/member-welcome.svelte`, `dashboard/*` |
| module-hub | 1 | 1 | module-hub | – | module-hub, server/module-hub | 28 / 0 | `settings/modules/+page.server.ts` |
| orchestrator | 8 | 4 | – | – | – | 0 / 0 | `server/boot.ts`, `llm/agent-loop.ts`, `onboarding/{assisted,founding}`, `overview/sources`, `activity/owner-log` |
| recap | 0 | 14 | recap | recap | components/recap | 1 / 0 | `dashboard/{inbox,sections}.ts`, `kernel/notification-tools.ts`, `plugins/routes.ts` |
| repos | 0 | 5 | repos | repos | – | 62 / 1 | `drive/sections.ts`, `routes/(nucleus)/drive/+layout.server.ts` |
| search-console | 0 | 3 | – | – | – | 54 / 0 | `plugins/routes.ts`, `shell/module-{copy,icon}.ts` |
| trace-hub | 6 | 0 | – | – | – | 0 / 0 | `job-queue/traces-tick`, `server/traces/hub-route`, `api/hub/traces/*`, `settings/traces-hub` |
| traces | 0 | 2 | traces | – | traces, server/traces | 30 / 3 | `job-queue/traces-tick` |
| website | 0 | 13 | website, website-services | – | server/website | 284 / 3 | `kernel/module-merge.ts`, `memory/brain-overview.ts`, `contribute.schema.ts` |

Cross-cutting core registries that name many modules (fix once, not per module): `src/lib/kernel/ui-parity.ts`, `src/lib/kernel/event-catalog.ts`, `src/lib/ai-usage/tasks.ts`, `src/lib/dashboard/{sections,inbox}.ts`, `src/lib/plugins/routes.ts`, `src/lib/shell/{nav,company-nav,module-copy,module-icon,module-name}.ts`, `src/lib/contribute/types.ts`, `modules/index.ts` (CALLS/COWORKERS ids), `server/job-queue/tick.ts`. Each should read the entry from the module's manifest (`release.json`) instead of a hard-coded id.

Hub modules (connect-hub, contribute-hub, trace-hub) are **imported** by core routes and ticks (25 files together) — the strongest reverse coupling after email. Their `/api/hub/*` routes and ticks belong in the module (module routes + module tick), not in `src/routes`.

## 4. Core vs module

| item | verdict | reason |
|---|---|---|
| assistant | core | 5 files of tools over `server/assistant` + agent runtime; the chat surface is core shell. |
| brand | module | Self-contained product; core keeps only the active-visual-set read for the re-skin. |
| calendar | module | Product module; needs oauth, llm, Jev, email port. |
| calls | module | Product module; move `$lib/calls/*` (11 files) back in; `calls/wire` → port package. |
| chat-gateway | core | Named by `kernel/gateway.ts`; inbound channels are kernel plumbing (10 specifiers, mostly agent/gateway). |
| company-modules | core | It *is* the out-of-process module host (`kernel/module-host/*`, eem/1). |
| connect-hub | module (hub-only) | Runs only on our hub; invert the 9 core imports into module routes/tick. |
| contacts | module | Product module, clean shape. |
| contribute | module | Product; `$lib/contribute/{types,contract}` → SDK/port package shared with contribute-hub. |
| contribute-hub | module (hub-only) | As connect-hub. |
| coworkers | module | Already official; depends on injected agent runtime + Messages ports. |
| demo | module | Small; guest-access lives in core auth → SDK auth service. |
| domains | module | Already official; `components/domains/*` + `$lib/domains/*` move in, email consumes it via `email.mail-domains` port. |
| drive | module | Biggest; takes `office/*` and `$lib/drive/*` with it; blob store injected. |
| email | **core** | Decided (sign-in mail). Its 100 core importers confirm. |
| members | core | Identity/roles; 3 files, everything it touches is `server/members`. |
| memory | core | The brain: 107 specifiers into `server/memory|brain`, 6 core importers, chat route depends on it. |
| messages | module | Product; `$lib/messages/*` moves in. |
| module-hub | module (hub-only) | Serves bundles on our hub; contracts it uses (`module-hub/contract`, `core-api-lock`, `contracts/module-*`) become SDK types. |
| orchestrator | core | Imported by boot, agent loop and onboarding (8 files); agent tools are kernel. |
| recap | module | Pilot. |
| repos | module | Needs GitHub client + office via Drive. |
| search-console | module | Small, oauth-only. |
| trace-hub | module (hub-only) | As connect-hub. |
| traces | module | `$lib/traces/*` wire format → SDK pure or port package with trace-hub. |
| website | module | Product; needs ee substrate + GitHub as injected services. |

## 5. Waves

SDK groups abbreviated: **T** types/context, **E** tool & errors, **V** events/jobs, **D** data/db (module-owned schema), **I** i18n, **A** auth/principals, **P** ports/embeds, **U** ui kit, **L** llm, **J** decisions, **O** oauth, **B** brain intake/reads, **X** ee/substrate/env/github, **M** mail via port, **F** drive files/blobs, **W** presence/push/voice, **R** approvals, **K** test kernel, **G** agent runtime.

Every wave touches shared files: `messages/{en,de}.json` (module keys move out), `drizzle/` + journal (schema moves), and the core registries in §3. Give each worktree its module dir plus its `$lib/<id>`/schema/port files only; the orchestrator serialises catalog, journal and registry edits at merge.

| wave | modules (parallel worktrees) | SDK groups needed (union) | per module |
|---|---|---|---|
| 2 (pilot, running) | recap | T E V D I A P L W | recap: T E V D I A P L W(push) + dashboard-section helper |
| 3a — hubs | trace-hub, contribute-hub, connect-hub | T V D P (+O for connect-hub) | trace-hub: T V D + traces wire; contribute-hub: T V D P + contribute wire; connect-hub: T A V D O X |
| 3b — small | demo, search-console | T E V D A I U O | demo: T E V D A; search-console: T E V D A I U O |
| 3c — reclassify to core | assistant, chat-gateway, members, company-modules, orchestrator, memory | – | Not SDK work: fold back into `src/` (announce per D5/no silent removals; tools/URLs unchanged). Can run alongside 3a/3b. |
| 4a | traces, contacts, module-hub, domains | + L J U X M B K | traces: T E V D I A L J U X; contacts: T E V D I A U L M B W K; module-hub: T E V D I A U L X K; domains: T E I A P U X + domain UI |
| 4b | calendar, repos, contribute | + O P B W | calendar: T E V D I A P U L J O M B W X; repos: T E V D I A P U L X + office via Drive tools; contribute: T E V D I A P U L B W X |
| 5a | calls, messages | + F W K | calls: T E A I P U L J M B W X K D; messages: T E V D I A P U L B W F K |
| 5b | coworkers, brand, website | + G R | coworkers: T E V D I A P U L J B R G K X; brand: T E V D I A P U L J F R W X + office; website: T E V D I A U L J B R X |
| 5c | drive (alone) | + office moved into the module | drive: all of the above minus G/O; brings `office/*` (52) + `$lib/drive/*` (14) + `drive-files` (9) |

Starting order inside the SDK: T E V D A I P (needed by every wave-3 module) → U L J → O X B M → W F R K G. Wave 4 can start per module as soon as its letters exist, it need not wait for the whole wave.

**11-30 unfinished moves:** finished the same evening (Drive, Calls, Messages; co-workers just before). Their branches were deleted; none of them is worth reviving. Left open from that entry and still relevant for wave 5: island `page.state` vs Back/Forward, `/calls` refresh re-running the whole load, and deriving the official-module spec lists from `modules/*/release.json` (worth doing before wave 3, it removes a merge conflict every parallel wave hits).

## 6. Appendix — per-module import map

† = imported only from spec files. `import()` = dynamic import (host wiring). Group names as in §2.

### assistant — 5 files, 9 specifiers (9 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/agent-runs/rename` | agent runtime | renameRunBody |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/server/agent-runs/access` | agent runtime | import() |
| `$lib/server/agent-runs/source` | agent runtime | import() |
| `$lib/server/assistant/conversation` | agent runtime | import() |
| `$lib/server/assistant/follow-ups` | agent runtime | followUpDueAt |
| `$lib/server/assistant/follow-ups-live` | agent runtime | FollowUpStore, import() |

### brand — 247 files, 68 specifiers (64 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/navigation` | ui kit | invalidateAll, replaceState |
| `$app/paths` | ui kit | resolve |
| `$app/state` | ui kit | page |
| `$env/dynamic/private` | ee/substrate/infra | env |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/brand-theme/contrast` † | module code still in core $lib | AA_TEXT, AA_UI, ContrastPair, THEME_CONTRAST_PAIRS, auditContrast, composite, contrastRatio, enforceContrast, pairContrast, parseColor |
| `$lib/brand-theme/emitter` | module code still in core $lib | accessibleTokens, toCssText |
| `$lib/brand-theme/font-stack` | module code still in core $lib | brandFontFamilies, primaryFamily, withFontFallback, withFontFallbacks |
| `$lib/brand-theme/fonts` | module code still in core $lib | FONT_CLASS_DISTANCE, FontClass, classifyFontFamily |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/page/company-header.svelte` | ui kit | default |
| `$lib/components/page/page-frame.svelte` | ui kit | default |
| `$lib/components/ui/alert` | ui kit | * (ns) |
| `$lib/components/ui/badge` | ui kit | Badge |
| `$lib/components/ui/breadcrumb` | ui kit | * (ns) |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/card` | ui kit | * (ns) |
| `$lib/components/ui/checkbox` | ui kit | Checkbox |
| `$lib/components/ui/dialog` | ui kit | * (ns) |
| `$lib/components/ui/dialog/dialog-content.svelte` | ui kit | dialogSurfaceClass |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/label` | ui kit | Label |
| `$lib/components/ui/select` | ui kit | * (ns) |
| `$lib/components/ui/switch` | ui kit | Switch |
| `$lib/components/ui/table` | ui kit | * (ns) |
| `$lib/components/ui/tabs` | ui kit | * (ns) |
| `$lib/components/ui/textarea` | ui kit | Textarea |
| `$lib/errors/agent-report` | tool/errors/http | ShownError, shownErrorOf |
| `$lib/files/signature` | drive files | detectSignatureMime |
| `$lib/kernel/approvals` † | approvals | InMemoryApprovalStore, StaticApprovalPolicy |
| `$lib/kernel/db-stores` | data/db | DbHandle |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/events` † | events/jobs/lifecycle | InMemoryEventSink |
| `$lib/kernel/modules` | types/context/manifest | InMemoryActivationStore, ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | actsAsMember, delegatedPrincipal, isDirectHuman |
| `$lib/kernel/registry` † | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor, ToolPrincipal |
| `$lib/module-host/ports` | ports/embeds | getPort |
| `$lib/module-kit/types` | types/context/manifest | PageProps, PageServerLoad, RequestHandler |
| `$lib/office/pdf/pdfjs` | office | openPdf |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/paraglide/runtime.js` | i18n | getLocale |
| `$lib/ports/drive` | ports/embeds | DriveSideFilesPort |
| `$lib/server/auth/require-admin` | auth/principals/members | requireAdmin |
| `$lib/server/auth/user-role` | auth/principals/members | getUserRole, isUserAdmin, kernelRolesFor |
| `$lib/server/boot` | events/jobs/lifecycle | appKernel |
| `$lib/server/brand-theme/font-cache` | module code still in core $lib | import() |
| `$lib/server/browser/errors` | ee/substrate/infra |  |
| `$lib/server/browser/executable` | ee/substrate/infra | BrowserProbe, requireBrowserExecutable |
| `$lib/server/company/live` | ee/substrate/infra | import() |
| `$lib/server/company/service` | ee/substrate/infra | CompanyDeps, readCompanyLogo |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/brand.schema` | module-schema (R4) | BrandExtractionVerdict, BrandGuidelineSetContext, brandCorpusStaging, brandCriteria, brandExtractionGuides, brandExtractionRounds, brandExtractionSessions, brandGlossary, brandGuideDecisions, brandGuidePictures, brandGuidelineSets, brandGuides, brandLexicon, brandSocialMedia, brandSocialPosts, brandVisualSets, brandVisualTokens, brandVoiceExamples |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/decisions/decide` | decisions (Jev) | import() |
| `$lib/server/decisions/kind` | decisions (Jev) | DecisionKind, defineDecisionKind |
| `$lib/server/errors/report` | tool/errors/http | GENERIC_SENTENCE, errorReport, refusalReport |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/errors` | llm gateway | LlmHttpError, LlmNotConfiguredError, LlmTimeoutError, isLlmHttpError, isLlmNotConfiguredError, isLlmTimeoutError |
| `$lib/server/llm/llm-client` | llm gateway | ChatAttachment, ChatMessage, import() |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/shell/area-nav` | ui kit | BRAND_TABS, currentAreaTab, openableTabs |
| `$lib/shell/href` | ui kit | appHref |
| `$lib/shell/title` | ui kit | docTitle |
| `$lib/utils.js` | ui kit | cn |
| `$lib/voice/dictation-field.svelte` | presence/push/voice | default |

### calendar — 111 files, 61 specifiers (57 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | deserialize, enhance |
| `$app/navigation` | ui kit | goto |
| `$app/paths` | ui kit | resolve |
| `$app/state` | ui kit | page |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/event-form/event-form-sections.svelte` | feature UI in core | default |
| `$lib/components/page/page-frame.svelte` | ui kit | default |
| `$lib/components/page/page-header.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/dialog` | ui kit | * (ns) |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/label` | ui kit | Label |
| `$lib/errors/agent-report` | tool/errors/http | AgentReport, ShownError, shownErrorOf |
| `$lib/gestures/swipe` | ui kit | Swipe |
| `$lib/gestures/swipe-action` | ui kit | swipe |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | import() |
| `$lib/kernel/event-catalog` | events/jobs/lifecycle | CoreEventType |
| `$lib/kernel/events` | events/jobs/lifecycle | import() |
| `$lib/kernel/modules` | types/context/manifest | InMemoryActivationStore, ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | actsAsMember, delegatedPrincipal |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/module-host/context` | types/context/manifest | OfficialModuleContext |
| `$lib/module-host/ports` | ports/embeds | bindPortActivations, clearPorts, getPort, providePort |
| `$lib/module-kit/types` | types/context/manifest | Actions, PageProps, PageServerLoad, RequestHandler |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/ports/calendar` | ports/embeds | CalendarCallEvent, CalendarCallEvents, CalendarInviteItem, CalendarInvites, CalendarMailScan, CalendarReminders, StoredMailRef |
| `$lib/ports/calls` | ports/embeds | CallsRefusalCode, CallsScheduler |
| `$lib/ports/email` | ports/embeds | InvitationMailRef, PersonalMail |
| `$lib/server/auth/user-role` | auth/principals/members | MemberRole, import() |
| `$lib/server/boot` | events/jobs/lifecycle | import() |
| `$lib/server/crypto/envelope` | data/db | decryptEnvelope, encryptEnvelope |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/calendar.schema` | module-schema (R4) | calendarAttendees, calendarBookingPages, calendarBookings, calendarCompanySettings, calendarConnections, calendarEvents, calendarMailInvites, calendarOauthStates, calendarPreferences, calendarProposals, calendarRemindersSent, calendarSyncOutbox |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/decisions/decide` | decisions (Jev) | import() |
| `$lib/server/decisions/kind` | decisions (Jev) | AnyDecisionKind, defineDecisionKind |
| `$lib/server/env/private-env` | ee/substrate/infra | import() |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/job-queue/constants` | events/jobs/lifecycle | CALENDAR_MAIL_PROPOSAL_JOB |
| `$lib/server/job-queue/enqueue` | events/jobs/lifecycle | import() |
| `$lib/server/job-queue/module-jobs` | events/jobs/lifecycle | provideModuleJobHandler |
| `$lib/server/job-queue/module-ticks` | events/jobs/lifecycle | provideModuleTick |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/errors` | llm gateway | LlmHttpError, LlmNotConfiguredError, isLlmNotConfiguredError |
| `$lib/server/llm/llm-client` | llm gateway | ChatMessage, import() |
| `$lib/server/mail/api-send` | mail | createMemoryRateLimiter |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/members/language-db` | i18n | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/memory/user-timezone` | brain/memory | import() |
| `$lib/server/oauth` | oauth | HostOAuth, OAuthClient, OAuthDeclaration, OAuthError, OAuthGrant |
| `$lib/server/oauth/callback` | oauth | oauthCallbackLocation |
| `$lib/server/oauth/protocol` † | oauth | pkceChallenge |
| `$lib/server/oauth/seal` † | oauth | grantSeal |
| `$lib/server/oauth/service` † | oauth | createHostOAuth |
| `$lib/server/oauth/store` † | oauth | memoryOAuthStore |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/server/plugins/background` | events/jobs/lifecycle | import() |
| `$lib/server/push/person` | presence/push/voice | import() |
| `$lib/shell/title` | ui kit | docTitle |

### calls — 144 files, 73 specifiers (71 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/navigation` | ui kit | afterNavigate, beforeNavigate, goto, invalidate, invalidateAll |
| `$app/paths` | ui kit | resolve |
| `$app/state` | ui kit | page |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/calls/call-presence.svelte` | module code still in core $lib | CallPresence, browserPresenceChannel |
| `$lib/calls/call-state` | module code still in core $lib | CallEvent, CallParticipant, CallTile, CallViewState, Device, EndReason, MediaFailure, callReducer, initialCallState, tilesOf |
| `$lib/calls/call-tab` | module code still in core $lib | callPath, callTabName, leaveDecision, openCallTab, reserveCallTab |
| `$lib/calls/client` | module code still in core $lib | AgendaClient, AgendaPointInput, BrainAnswerDto, BrainClient, CallBrainDto, CallChatMessageDto, CallChatPage, CallDto, CallRequestError, CallTokenDto, CallsClient, ChatClient, LiveCallClient, ScheduleCall, ScheduleResult, SharedBrainAnswerDto, agendaClient, brainClient, callsClient, chatClient, guestAgendaClient, guestCallsClient, guestChatClient, problemOf, shownProblemOf |
| `$lib/calls/devices` | module code still in core $lib | DEVICES_KEY, DEVICE_KINDS, DeviceInfo, DeviceKind, DeviceLists, DeviceStorage, deviceOptions, emptyDeviceLists, forget, readRemembered, remember, selectedDevice |
| `$lib/calls/format` | module code still in core $lib | CALLS_DEPENDENCY, callClock, historyOf, readingTurns |
| `$lib/calls/live-calls.svelte` | module code still in core $lib | getLiveCalls |
| `$lib/calls/media-settings` | module code still in core $lib | DEFAULT_MEDIA, MEDIA_KEY, MediaSettings, VIDEO_QUALITIES, VIDEO_QUALITY_LABEL, VideoQuality, audioCaptureOf, readMedia, saveMedia, videoCaptureOf, videoEncodingOf |
| `$lib/calls/waiting` | module code still in core $lib | inTheRoom |
| `$lib/calls/wire` | module code still in core $lib | BrainAnswerDto, CallAgendaPointDto, CallBrainDto, CallCalendarPlacement, CallChatMessageDto, CallChatPage, CallDto, CallTokenDto, CallTranscriptDto, GuestInvitation, GuestJoinDto, GuestPageView, ScheduleResult, TranscriptSegmentDto |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/event-form/event-form-sections.svelte` | feature UI in core | default |
| `$lib/components/event-form/guest-picker.svelte` | feature UI in core | EmailGuest, isEmail |
| `$lib/components/keys/enter-sends` | ui kit | enterSends |
| `$lib/components/page/page-frame.svelte` | ui kit | default |
| `$lib/components/page/page-header.svelte` | ui kit | default |
| `$lib/components/page/public-frame.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/dialog` | ui kit | * (ns) |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/label` | ui kit | Label |
| `$lib/components/user-avatar.svelte` | ui kit | default |
| `$lib/errors/agent-report` | tool/errors/http | ShownError |
| `$lib/kernel/errors` | tool/errors/http | KernelError, import() |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | actsAsMember |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/module-host/ports` | ports/embeds | import() |
| `$lib/module-kit/types` | types/context/manifest | PageProps, PageServerLoad, RequestHandler |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/ports/calendar` | ports/embeds | CalendarCallEvents |
| `$lib/ports/calls` | ports/embeds | CallsInCall, CallsScheduler |
| `$lib/ports/messages` | ports/embeds | ConversationKind, MessagesCallContexts, MessagesCallLog |
| `$lib/profile/profile` | auth/principals/members | import() |
| `$lib/server/auth` | auth/principals/members | import() |
| `$lib/server/auth/user-role` | auth/principals/members | import() |
| `$lib/server/csrf` † | tool/errors/http | isCsrfExempt, isForbiddenCrossSiteForm |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/calls.schema` | module-schema (R4) | callBrainAnswers, callBrainListens, callChatImages, callChatMessages, callGuests, callParticipants, callRecaps, callTranscriptSegments, calls |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/decisions/decide` | decisions (Jev) | import() |
| `$lib/server/decisions/kind` | decisions (Jev) | defineDecisionKind |
| `$lib/server/env/private-env` | ee/substrate/infra | import() |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/images/chat-image` | presence/push/voice | MAX_CHAT_IMAGE_UPLOAD_BYTES, chatImageTooLargeMessage, compressChatImage |
| `$lib/server/llm/audio-upload` | llm gateway | readAudioUpload |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/empty-reply` | llm gateway | EmptyReplyError, emptyReplyReport, findEmptyReplyError |
| `$lib/server/llm/errors` | llm gateway | import() |
| `$lib/server/llm/llm-client` | llm gateway | import() |
| `$lib/server/llm/output-language` | i18n | assertOutputScript, outputLanguageInstruction |
| `$lib/server/llm/stt-audio` | llm gateway | sttFormatFromMime |
| `$lib/server/llm/stt-client` | llm gateway | import() |
| `$lib/server/llm/user-language` | i18n | import() |
| `$lib/server/mail` | mail | import() |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/members/language-db` | i18n | import() |
| `$lib/server/overview/sources` | brain/memory | import() |
| `$lib/server/presence` | presence/push/voice | import() |
| `$lib/server/push/person` | presence/push/voice | import() |
| `$lib/server/qa/compose-answer` | brain/memory | import() |
| `$lib/server/settings/notification-settings` | presence/push/voice | import() |
| `$lib/shell/title` | ui kit | docTitle |
| `$lib/test/voice-doubles` † | test-kernel | FakeMediaRecorder, installVoiceDoubles |
| `$lib/voice/clip-speech` | presence/push/voice | clipHasSpeechLevelSound, decodeClip |
| `$lib/voice/dictation-insert` | presence/push/voice | dictateInto |
| `$lib/voice/microphone` | presence/push/voice | STALE_MICROPHONE_NOTE |
| `$lib/voice/voice-dictation.svelte` | presence/push/voice | default |
| `$lib/voice/voice-message` | presence/push/voice | micLevelFromSamples |

### chat-gateway — 12 files, 10 specifiers (7 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | moduleSource |
| `$lib/kernel/errors` † | tool/errors/http | KernelError |
| `$lib/kernel/events` | events/jobs/lifecycle | EventSink, InMemoryEventSink, emitKernelEvent |
| `$lib/kernel/gateway` | agent runtime | AllowlistEntry, AllowlistStore, Brain, CHAT_GATEWAY_ALLOWLIST_TOOLS, CHAT_GATEWAY_MODULE_ID, GatewaySession, SessionStore, TelegramSessionRef |
| `$lib/kernel/modules` | types/context/manifest | InMemoryActivationStore, ModuleManifest, ModuleRegistry |
| `$lib/kernel/principals` † | auth/principals/members | PersonRef |
| `$lib/kernel/registry` † | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolDescriptor |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/gateway.schema` | data/db | kernelGatewayAllowlist, kernelGatewaySessions |

### company-modules — 17 files, 39 specifiers (32 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | moduleSource |
| `$lib/kernel/db-stores` | data/db | DbHandle |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/event-catalog` | events/jobs/lifecycle | CORE_EVENTS |
| `$lib/kernel/events` | events/jobs/lifecycle | EventSink, emitKernelEvent |
| `$lib/kernel/manifest-schema` | types/context/manifest | isCompanyModuleName |
| `$lib/kernel/module-host/db-stores` | data/db | DbCursorStore, DbModulePrincipals, DbModuleStore, DbSharingStore, dbEventFeed |
| `$lib/kernel/module-host/host` | types/context/manifest | ModuleHost, ModuleSessionView |
| `$lib/kernel/module-host/memory` † | types/context/manifest | InMemoryModuleStore, InMemorySharingStore |
| `$lib/kernel/module-host/notices` | types/context/manifest | ModuleNotice, NoticeViewer, moduleNotices |
| `$lib/kernel/module-host/sdk-sources` | types/context/manifest | APACHE_LICENSE_TEXT, MODULE_SDK_SOURCES |
| `$lib/kernel/module-host/testing/fake-workload` † | test-kernel | FakeModuleWorkload |
| `$lib/kernel/module-host/testing/hello` † | test-kernel | HELLO_DIR, helloManifest, helloVersion |
| `$lib/kernel/module-host/testing/kernel` † | test-kernel | AGENT, MEMBER, OWNER, TestHostKernel, testHostKernel, until |
| `$lib/kernel/module-host/types` | types/context/manifest | ModuleBundles, ModuleDataRepo, ModuleRecord, ModuleStore, ModuleWorkloadPort, PublishedVersion, SharingAcceptance, SharingStore, SystemPinPort |
| `$lib/kernel/modules` | types/context/manifest | ActivationStore, ModuleManifest, ModuleRegistry |
| `$lib/kernel/principals` | auth/principals/members | isDirectHuman |
| `$lib/kernel/registry` | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor, ToolPrincipal |
| `$lib/kernel/ui-slots` | types/context/manifest | CORE_UI_SLOTS |
| `$lib/module-hub/contract` | types/context/manifest | HubRunAnswer |
| `$lib/server/auth/user-role` | auth/principals/members | import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/ee/client` | ee/substrate/infra | EeClient, SubstrateUnavailableError |
| `$lib/server/gitstore/engine` | ee/substrate/infra | GitAuthor, GitRunner, spawnGit |
| `$lib/server/gitstore/live` | ee/substrate/infra | import() |
| `$lib/server/gitstore/system` | ee/substrate/infra | import() |
| `$lib/server/mcp/server` † | agent runtime | createMcpServer |
| `$lib/server/module-db-live` | data/db | import() |
| `$src:contracts/core-api-version` | types/context/manifest | CORE_API_VERSION |
| `$src:contracts/fixtures/module-hub-test-key` | test-kernel | TEST_ONLY_MODULE_HUB_ORIGIN, TEST_ONLY_MODULE_HUB_PRIVATE_KEY_PKCS8, TEST_ONLY_MODULE_HUB_PUBLIC_KEY_SPKI |
| `$src:contracts/module-bundle` | types/context/manifest | BundleFile, createBundle, forbiddenBundlePath, readBundle, sha256Hex |
| `$src:contracts/module-manifest` | types/context/manifest | MODULE_MANIFEST_FILE, ModuleManifestV1, kernelModuleId, manifestCatalogGaps, manifestSha256, moduleIdSchema, parseModuleManifestYaml, satisfiesCoreApi |
| `$src:contracts/module-receipt` | types/context/manifest | ModuleReceiptV1, signReceipt, verifyReceipt |
| `$src:contracts/module-workload` | types/context/manifest | MODULE_LOG_LINES, ModuleEgressRecord, ModuleRunState, ModuleView |
| `$src:contracts/sdk/core-api` | types/context/manifest | CORE_API_TOOL_NAMES |
| `$src:src/cli/args` † | agent runtime | parseCliArgs |
| `$src:src/cli/commands` † | agent runtime | dispatchCommand |
| `$src:src/lib/module-hub/contract` | types/context/manifest | HubProblem, HubRunAnswer, MODULE_HUB_PATHS, hubModulePublishV1, hubModuleRunV1, hubPublishAnswer, hubRefusalAnswer, hubRunAnswer |

### connect-hub — 10 files, 15 specifiers (15 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolDescriptor |
| `$lib/server/auth` | auth/principals/members | import() |
| `$lib/server/boot` | events/jobs/lifecycle | import() |
| `$lib/server/connect/hub-auth` | ee/substrate/infra | import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/connect-hub.schema` | module-schema (R4) | connectHubDaily, connectHubHandoff, connectHubState |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/env/private-env` | ee/substrate/infra | import() |
| `$lib/server/oauth/apps` | oauth | import() |
| `$lib/server/oauth/db-store` | oauth | import() |
| `$lib/server/oauth/errors` | oauth | OAuthError |
| `$lib/server/oauth/protocol` | oauth | Fetch, accountEmail, authorizationUrl, exchangeCode, newPkce, newState, refreshGrant |
| `$lib/server/oauth/providers` | oauth | ClientConfig, ClientSettings, OAUTH_PROVIDERS, OAuthProviderId, PROVIDER_LABEL, clientConfig, identityScopes, import(), resolveClientSettings |
| `$lib/server/oauth/seal` | oauth | RelaySeal, import(), relaySeal |

### contacts — 75 files, 48 specifiers (46 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | deserialize, enhance |
| `$app/navigation` | ui kit | invalidateAll |
| `$app/paths` | ui kit | resolve |
| `$app/state` † | ui kit | page |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/page/section-header.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/info-popover.svelte` | ui kit | default |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/label` | ui kit | Label |
| `$lib/components/ui/textarea` | ui kit | Textarea |
| `$lib/errors/agent-report` | tool/errors/http | AgentReport, ShownError, shownErrorOf |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | import() |
| `$lib/kernel/event-catalog` | events/jobs/lifecycle | CoreEventType |
| `$lib/kernel/events` | events/jobs/lifecycle | import() |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | actsAsMember, delegatedPrincipal |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/members/former-member` | auth/principals/members | formerMemberLabel |
| `$lib/module-kit/types` | types/context/manifest | Actions, LayoutServerLoad, PageProps, PageServerLoad, RequestHandler |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/server/auth/user-role` | auth/principals/members | MemberRole, import() |
| `$lib/server/boot` | events/jobs/lifecycle | appKernel, import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/contacts.schema` | module-schema (R4) | contactCompanySettings, contactLogEntries, contactNextUp, contactPreferences, contactShares, contacts |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/email.schema` | module-schema (R4) | mailMessages |
| `$lib/server/db/execute-rows` | data/db | rowsFromDbExecute |
| `$lib/server/db/inbox.schema` | data/db | inboxMessages |
| `$lib/server/db/team.schema` | data/db | memberGroupMember |
| `$lib/server/errors/report` | tool/errors/http | errorReport |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/errors` | llm gateway | LlmHttpError, LlmNotConfiguredError, isLlmHttpError, isLlmNotConfiguredError |
| `$lib/server/llm/llm-client` | llm gateway | ChatMessage, import() |
| `$lib/server/mail/mailbox-access` | mail | import() |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/members/former` | auth/principals/members | import() |
| `$lib/server/members/groups-db-store` | auth/principals/members | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/memory/user-timezone` | brain/memory | import() |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/shell/title` | ui kit | docTitle |
| `$lib/table/sort` | ui kit | SortState, nextSort, sortRows |
| `$lib/table/sortable-head.svelte` | ui kit | default |
| `$lib/test/voice-doubles` † | test-kernel | FakeMediaRecorder, installVoiceDoubles |
| `$lib/voice/transcribe-voice-clip` | presence/push/voice | VOICE_TRANSCRIBE_URL, appendVoiceTranscript |
| `$lib/voice/voice-dictation.svelte` | presence/push/voice | default |

### contribute — 70 files, 49 specifiers (48 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | enhance |
| `$app/navigation` | ui kit | invalidate |
| `$app/paths` | ui kit | resolve |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId, aiTaskOperation |
| `$lib/app-version` | ee/substrate/infra | APP_VERSION |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/keys/enter-sends` | ui kit | enterSends |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/popover` | ui kit | * (ns) |
| `$lib/contribute/contract` | module code still in core $lib | HUB_CONTRIBUTION_KEYS, HUB_PATHS, HubContributionV1, hubContributionV1, hubRegisterV1, signHubRequest, verifyHubRequest |
| `$lib/contribute/hub-board` | module code still in core $lib | groupHubProposals |
| `$lib/contribute/hub-types` | module code still in core $lib | HubProposalDto |
| `$lib/contribute/types` | module code still in core $lib | CONTRIBUTION_AREAS, CONTRIBUTION_KINDS, CONTRIBUTION_MAX_LENGTH, CONTRIBUTION_NOTE_MAX_LENGTH, CONTRIBUTION_STATUSES, ContributionArea, ContributionCheck, ContributionDto, ContributionKind, ContributionStatus, MyVote, OPEN_STATUSES |
| `$lib/errors/agent-report` | tool/errors/http | AgentReport |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | import() |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/event-catalog` | events/jobs/lifecycle | CoreEventType |
| `$lib/kernel/events` | events/jobs/lifecycle | import() |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/members/former-member` | auth/principals/members | formerMemberLabel |
| `$lib/module-host/context` | types/context/manifest | OfficialModuleContext |
| `$lib/module-kit/types` | types/context/manifest | Actions, PageServerLoad, RequestHandler |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/paraglide/runtime` † | i18n | setLocale |
| `$lib/ports/contribute` | ports/embeds | ContributeInstallIdentity |
| `$lib/ports/contribute-hub` | ports/embeds | ContributeHubBoard |
| `$lib/server/auth/require-capability` | auth/principals/members | requireCapability |
| `$lib/server/auth/user-role` | auth/principals/members | import() |
| `$lib/server/boot` | events/jobs/lifecycle | import() |
| `$lib/server/crypto/envelope` | data/db | decryptEnvelope, encryptEnvelope |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase, appDbAsyncLocal, getDb |
| `$lib/server/db/contribute.schema` | module-schema (R4) | contributeOutbox, contributeShareSettings, contributionVotes, contributions |
| `$lib/server/env/private-env` | ee/substrate/infra | env |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/gitstore/keys` | ee/substrate/infra | import() |
| `$lib/server/job-queue/module-ticks` | events/jobs/lifecycle | provideModuleTick |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/errors` | llm gateway | LlmNotConfiguredError, isLlmNotConfiguredError |
| `$lib/server/llm/llm-client` | llm gateway | ChatMessage, import() |
| `$lib/server/llm/provider-ready` | llm gateway | import() |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/members/former` | auth/principals/members | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/server/overview/sources` | brain/memory | import() |
| `$lib/voice/transcribe-voice-clip` | presence/push/voice | appendVoiceTranscript |
| `$lib/voice/voice-dictation.svelte` | presence/push/voice | default |

### contribute-hub — 13 files, 10 specifiers (10 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/contribute/contract` | module code still in core $lib | HUB_HEADERS, HUB_MAX_SKEW_MS, HUB_PATHS, HubContributionV1, hubContributionV1, hubRegisterV1, signHubRequest, verifyHubRequest |
| `$lib/contribute/hub-types` | module code still in core $lib | HubProposalDto |
| `$lib/contribute/types` | module code still in core $lib | CONTRIBUTION_STATUSES, ContributionArea, ContributionKind, ContributionStatus, OPEN_STATUSES |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/ports/contribute-hub` | ports/embeds | ContributeHubBoard |
| `$lib/server/boot` | events/jobs/lifecycle | import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/contribute.schema` | module-schema (R4) | hubContributions, hubInstalls, hubRequestCounts, hubSeenSignatures |

### coworkers — 48 files, 77 specifiers (64 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/state` | ui kit | page |
| `$lib/components/page/company-header.svelte` | ui kit | default |
| `$lib/components/page/page-frame.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/dialog` | ui kit | * (ns) |
| `$lib/coworkers/action-feedback.svelte` | module code still in core $lib | default |
| `$lib/coworkers/action-result` | module code still in core $lib | feedbackFor |
| `$lib/coworkers/avatar-presets` | module code still in core $lib | COWORKER_AVATAR_PRESET_IDS, CoworkerAvatarPresetId, coworkerAvatarPresetUrl, isCoworkerAvatarPresetId, isCoworkerAvatarPresetUrl |
| `$lib/coworkers/coworker-card.svelte` | module code still in core $lib | default |
| `$lib/coworkers/coworker-create-form.svelte` | module code still in core $lib | default |
| `$lib/coworkers/errors` | module code still in core $lib | CoworkerError |
| `$lib/coworkers/handle` | module code still in core $lib | coworkerEmail, mentionHandleOf |
| `$lib/coworkers/model-family` | module code still in core $lib | ChatModelOption, EIGENINFERENCE_LABEL, chatModelOption |
| `$lib/coworkers/org-diagram.svelte` | module code still in core $lib | default |
| `$lib/kernel/agent` | agent runtime | AgentConfig, CoworkerSource |
| `$lib/kernel/agent-runtime` | agent runtime | AgentRuntime |
| `$lib/kernel/approvals` † | approvals | InMemoryApprovalModeStore, InMemoryApprovalStore, ModeAwareApprovalPolicy |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | actsAsMember, coworkerPrincipal |
| `$lib/kernel/registry` | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor, ToolPrincipal |
| `$lib/messages/handles` | module code still in core $lib | mentionedIds |
| `$lib/module-host/mount-table` | types/context/manifest | import() |
| `$lib/module-host/ports` | ports/embeds | bindPortActivations, clearPorts, getPort, onPortChange |
| `$lib/module-host/source` † | types/context/manifest | provideOfficialPortsFromSource |
| `$lib/module-kit/types` | types/context/manifest | Actions, PageProps, PageServerLoad |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/ports/coworkers` | ports/embeds | AccountableHuman, CoworkerNotice, CoworkerRunEntry, CoworkerView, CoworkersDirectoryPort, CoworkersNoticesPort, CoworkersPresencePort, CoworkersTasksPort, EventSubscriptionsView, OrgChartEntry |
| `$lib/ports/messages` | ports/embeds | Conversation, ConversationKind, CoworkerPresencePort, CoworkerPresenceStatus, MessageDto, MessageFrames, MessagesChat, MessagesLive, Person, StreamFrame, TypingBoardPort, TypingEntry |
| `$lib/profile/profile` | auth/principals/members | avatarUrl, isAvatarSha |
| `$lib/server/activity/trace-context` | events/jobs/lifecycle | import() |
| `$lib/server/activity/trace-cost` | events/jobs/lifecycle | import() |
| `$lib/server/agent/ledger-spend` | agent runtime | import() |
| `$lib/server/agent/runtime-host` | agent runtime | import() |
| `$lib/server/auth/coworker-sign-in` † | auth/principals/members | import() |
| `$lib/server/auth/require-capability` | auth/principals/members | requireCapability |
| `$lib/server/auth/roles` | auth/principals/members | MemberRole, isAdminRole |
| `$lib/server/auth/user-role` | auth/principals/members | import() |
| `$lib/server/capture/queue-capture` † | brain/memory | import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/auth-db` | data/db | authDb |
| `$lib/server/db/auth.schema` | data/db | UserKind, user |
| `$lib/server/db/context` | data/db | AppDatabase, appDbAsyncLocal, appReservedSqlAsyncLocal, requestScopeAsyncLocal |
| `$lib/server/db/coworker-events.schema` | module-schema (R4) | COWORKER_EVENT_KINDS, COWORKER_EVENT_OUTCOMES, COWORKER_EVENT_ROUTE_OUTCOMES, CoworkerEventKind, CoworkerEventOutcome, CoworkerEventRouteOutcome, coworkerEventObservation, coworkerEventRoute, coworkerEventSubscription |
| `$lib/server/db/coworkers.schema` | module-schema (R4) | COWORKER_RUN_STATUSES, COWORKER_STOP_REASONS, COWORKER_TRIGGER_KINDS, CoworkerRunStatus, CoworkerStopReason, CoworkerTriggerKind, coworkerProfile, coworkerRhythm, coworkerRun, coworkerRunNotice, orgPosition, orgPositionReport |
| `$lib/server/db/tenant-context` | data/db | billingUserAsyncLocal, tenantUserAsyncLocal |
| `$lib/server/decisions/decide` | decisions (Jev) | DecideManyItem, DecideManyOptions, DecisionResult, import() |
| `$lib/server/decisions/kind` | decisions (Jev) | DecisionKind, DecisionKindDef, defineDecisionKind |
| `$lib/server/drive-files/test-store` † | test-kernel | sharedTestDriveStore |
| `$lib/server/fleet/seat-count` † | ee/substrate/infra | import() |
| `$lib/server/job-queue/module-ticks` | events/jobs/lifecycle | moduleTick, provideModuleTick |
| `$lib/server/kernel/principal-scope` † | auth/principals/members | livePrincipalScope |
| `$lib/server/llm/eigen-inference-facing` | llm gateway | facingErrorMessage |
| `$lib/server/llm/empty-reply` | llm gateway | emptyReplySentence, findEmptyReplyError |
| `$lib/server/llm/errors` | llm gateway | import() |
| `$lib/server/llm/member-daily-cap` | llm gateway | import() |
| `$lib/server/llm/model-pool` | llm gateway | ModelNotInPoolError, assertPoolModel, chatModels, import(), isPoolModel |
| `$lib/server/llm/slots` | llm gateway | SlotSource, import() |
| `$lib/server/members/db-store` † | auth/principals/members | import() |
| `$lib/server/members/service` † | auth/principals/members | import() |
| `$lib/server/memory/assigned-tasks/live` | brain/memory | import() |
| `$lib/server/memory/assigned-tasks/service` | brain/memory | AssignedTaskError, AssignedTaskView, CoworkerTaskEvent, import() |
| `$lib/server/memory/create-user-project` † | brain/memory | import() |
| `$lib/server/memory/project-next-action` † | brain/memory | import() |
| `$lib/server/memory/reminders/schedule` | brain/memory | ReminderScheduleError, Weekday, WeeklySchedule, dueOccurrences, nextOccurrence, validateSchedule |
| `$lib/server/memory/shared-memory-keys` † | brain/memory | import() |
| `$lib/server/memory/user-timezone` | brain/memory | import() |
| `$lib/server/org/form-input` | ee/substrate/infra | cardInput, seatInput |
| `$lib/server/org/org-people` | ee/substrate/infra | loadOrgPeople |
| `$lib/server/org/page-actions` | ee/substrate/infra | field, runAction |
| `$lib/server/org/person-run` | ee/substrate/infra | PersonRunner, personRun |
| `$lib/server/overview/sources` | brain/memory | import() |
| `$lib/server/profile/avatar` | auth/principals/members | AvatarStage, avatarBlobs, import() |
| `$lib/server/shutdown` | events/jobs/lifecycle | import() |
| `$lib/server/text-files/service` † | brain/memory | import() |
| `$lib/shell/title` | ui kit | docTitle |

### demo — 18 files, 12 specifiers (12 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/events` | events/jobs/lifecycle | EventSink, emitKernelEvent |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor, ToolPrincipal |
| `$lib/server/auth` | auth/principals/members | auth |
| `$lib/server/auth/user-role` | auth/principals/members | getUserRole, personFor |
| `$lib/server/db` | data/db | withDbUser |
| `$lib/server/demo/guest-access` | auth/principals/members | DEFAULT_DEMO_GUEST_EMAIL, DemoGuestDeps, DemoGuestUserRecord, MAX_DEMO_AI_CALLS_PER_IP, configureDemoGuestAccess, memoryDemoGuestStore, readDemoGuestAccess |
| `$lib/server/demo/guest-access-db` | auth/principals/members | dbDemoGuestStore, findDemoGuestUserByEmail, findDemoGuestUserById, isDemoModuleActiveInDb |
| `$lib/server/members` | auth/principals/members | humanActor, inviteMember, memberDeps |
| `$lib/server/members/accept` | auth/principals/members | createInvitedAccount |
| `$lib/server/members/db-store` | auth/principals/members | dbMemberStore |

### domains — 19 files, 33 specifiers (32 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | enhance |
| `$app/navigation` | ui kit | invalidateAll |
| `$lib/components/domains/domain-buy.svelte` | feature UI in core | default |
| `$lib/components/domains/domain-connect.svelte` | feature UI in core | default |
| `$lib/components/domains/domain-progress.svelte` | feature UI in core | default |
| `$lib/components/domains/domain-section.svelte` | feature UI in core | default |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/domains/contract` | module code still in core $lib | BoughtDomain |
| `$lib/domains/host-status` | module code still in core $lib | decodeShows |
| `$lib/domains/hostname` | module code still in core $lib | hostnameSchema, registrableDomainOf |
| `$lib/domains/list` | module code still in core $lib | DomainView, ExpectedRecord, HostView, HostedAddressUse, HostedAddressView |
| `$lib/domains/registrant-defaults` | module code still in core $lib | EMPTY_REGISTRANT |
| `$lib/domains/rows` | module code still in core $lib | mailNote |
| `$lib/errors/agent-report` | tool/errors/http | ErrorReport, shownErrorOf |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/registry` † | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/module-host/context` | types/context/manifest | OfficialModuleContext |
| `$lib/module-kit/types` | types/context/manifest | Actions, PageProps, PageServerLoad |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/ports/email` | ports/embeds | EmailMailDomains, MailDomain, MailRecordInput, default |
| `$lib/server/auth/require-capability` | auth/principals/members | requireCapability |
| `$lib/server/domains/client` | ee/substrate/infra | DomainsApiError, import() |
| `$lib/server/domains/env` | ee/substrate/infra | domainsFromEnv, import() |
| `$lib/server/domains/registrant-defaults` | ee/substrate/infra | registrantDefaults |
| `$lib/server/domains/targets` | ee/substrate/infra | HostTargetError, HttpsChange, Shows, ShowsTarget, TargetChange, httpsOnlyOf, removeTarget, setHttpsOnly, setTarget, showsOf |
| `$lib/server/ee/client` | ee/substrate/infra | EeClient, EeStatus, HostedAddress, SubstrateError, SubstrateUnavailableError |
| `$lib/server/ee/human` | ee/substrate/infra | requireHuman |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/website/owner-run` | ee/substrate/infra | ownerRun |
| `$lib/shell/title` | ui kit | docTitle |

### drive — 209 files, 149 specifiers (135 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/navigation` | ui kit | afterNavigate, beforeNavigate, goto, invalidate, invalidateAll |
| `$app/paths` | ui kit | resolve |
| `$app/state` | ui kit | page |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/checkbox` | ui kit | Checkbox |
| `$lib/components/ui/dialog` | ui kit | * (ns) |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/label` | ui kit | Label |
| `$lib/components/ui/textarea` | ui kit | Textarea |
| `$lib/drive/api` | module code still in core $lib | AccessLevel, AppPreview, AppStatus, ArchiveGroup, ArchiveSuggestions, Crumb, DriveApiError, DriveItem, DriveOrigin, FolderSuggestion, GrantEntry, GrantSubject, ItemDescription, LockHolder, NewFolderSuggestion, PreviewState, Revision, RevisionDiff, ShareTargets, Unarchived, UploadResult, driveApi, formatSize, import() |
| `$lib/drive/autosave` | module code still in core $lib | AutosaveState, LockLostError, createAutosave |
| `$lib/drive/bulk` | module code still in core $lib | BULK_LABEL, BulkOutcome, BulkRequest, bulkOutcome, confirmDeleteText, runBulk |
| `$lib/drive/csv-grid` | module code still in core $lib | Grid, emptyGrid, insertColumn, insertRow, moveColumn, moveRow, parseClipboardBlock, parseCsv, pasteBlock, removeColumn, removeRow, serializeCsv, setCell, width |
| `$lib/drive/display` | module code still in core $lib | DriveItemKind, datedLabel, driveItemKind, hasThumbnail, initialsOf, shortWhen, textPreviewOf |
| `$lib/drive/drive-uploads` | module code still in core $lib | DRIVE_UPLOADS_KEY, driveUploads |
| `$lib/drive/markdown-editor` | module code still in core $lib | MarkdownAction, MarkdownEditorHandle, createMarkdownEditor |
| `$lib/drive/return-to` | module code still in core $lib | safeReturnTo |
| `$lib/drive/sections` | module code still in core $lib | GITHUB_SOURCE, githubButtonLabel |
| `$lib/drive/selection` | module code still in core $lib | BulkAction, HeaderState, Selection, bulkActions, clickSelect, headerState, keepOnly, selKey, toggleAll |
| `$lib/drive/shown-error` | module code still in core $lib | driveShownError |
| `$lib/drive/upload` | module code still in core $lib | ConflictDecision, UploadConflict, UploadPlan, collectDropped, droppedSources, entriesFromPicked, planUpload |
| `$lib/drive/upload-manager` | module code still in core $lib | NO_UPLOADS, UploadManager, UploadSnapshot |
| `$lib/drive/upload-notes` | module code still in core $lib | batchNote, jobStatusText |
| `$lib/errors/agent-report` | tool/errors/http | ErrorReport, ShownError |
| `$lib/gestures/side-swipe-action` † | ui kit | import() |
| `$lib/kernel/approvals` † | approvals | InMemoryApprovalStore, StaticApprovalPolicy |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | actsAsMember, delegatedPrincipal |
| `$lib/kernel/registry` † | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/messages/composer` | module code still in core $lib | DriveFileOption, DriveFolderOption |
| `$lib/module-kit/types` | types/context/manifest | PageProps, PageServerLoad, RequestHandler |
| `$lib/office/kinds` | office | OFFICE_LABEL, OFFICE_MIME, OfficeKind, OfficeNotSupportedError, READ_ONLY_OFFICE_KINDS, XLSM_MIME, hasOfficeSignature, isOfficeKind |
| `$lib/office/office-viewer-loader.svelte` | office | default |
| `$lib/office/ooxml/package` | office | OpcError, import() |
| `$lib/office/pdf/annotate-model` | office | AnnotationEdit, PdfAnnotation, Rect, import() |
| `$lib/office/pdf/edit` | office | PageBox, PdfEdits, import(), readPdfContents |
| `$lib/office/pdf/fixtures` † | test-kernel | encryptedPdf, makeFormPdf, makePdf |
| `$lib/office/pdf/forms` | office | import() |
| `$lib/office/pdf/organise` | office | OrganiseResult, PdfSource, import() |
| `$lib/office/pdf/organise-plan` | office | pageRangesLabel |
| `$lib/office/pdf/text` † | office | extractText |
| `$lib/office/text` | office | extractOfficeText |
| `$lib/office/viewers` | office | OFFICE_VIEWERS |
| `$lib/office/xlsx/calc` | office | createCalc |
| `$lib/office/xlsx/cells-edit` | office | CLEAR_WHAT, MERGE_MODES, import() |
| `$lib/office/xlsx/chart-anchor` | office | import() |
| `$lib/office/xlsx/chart-ops` | office | import() |
| `$lib/office/xlsx/chart-read` | office | ChartKind, Grouping, LegendPos |
| `$lib/office/xlsx/chart-write` | office | AxisPatch, LabelPatch, SeriesDef |
| `$lib/office/xlsx/clip` | office | PASTE_MODES, import() |
| `$lib/office/xlsx/collab/protocol` | office | Author, ChangeBody, JoinView, LogBody, LogEntry, MAX_BATCH, Peer, PresenceUpdate, StreamEvent, SubmitRequest, SubmitResponse, carriesSecret, peerColor, pinChange, rebaseItems, unpinned |
| `$lib/office/xlsx/collab/replica` | office | applyBody, seedOf, toWire |
| `$lib/office/xlsx/collab/transform` | office | SHEET_OP_NAMES |
| `$lib/office/xlsx/cond-format` | office | CfRuleInput, CfRuleView, CfStyle, cfRulesOf, import() |
| `$lib/office/xlsx/convert` | office | ConversionLoss, import() |
| `$lib/office/xlsx/drawing` | office | import(), readDrawing |
| `$lib/office/xlsx/drawing-ops` | office | SHAPE_GEOMETRIES, import() |
| `$lib/office/xlsx/editor` | office | SheetEditor, createSheetEditor, import() |
| `$lib/office/xlsx/fill` | office | FILL_SERIES, import() |
| `$lib/office/xlsx/filter` | office | import() |
| `$lib/office/xlsx/find` | office | import() |
| `$lib/office/xlsx/format-cells` | office | import() |
| `$lib/office/xlsx/hyperlinks` | office | hyperlinksOf, import() |
| `$lib/office/xlsx/names` | office | import(), listNames |
| `$lib/office/xlsx/new-workbook` | office | import() |
| `$lib/office/xlsx/notes` † | office | readNotes |
| `$lib/office/xlsx/ops` | office | SheetOp, import(), prepareSave |
| `$lib/office/xlsx/panes` | office | import() |
| `$lib/office/xlsx/pivot` | office | import(), readSheetPivots |
| `$lib/office/xlsx/print` | office | PAPER_SIZES, import(), pageSetupOf, viewOptionsOf |
| `$lib/office/xlsx/print-pdf` | office | BrowserUnavailableError, ExportPdfDeps, PdfBrowserLauncher, PdfBrowserUnavailableError, PdfPage, exportWorkbookPdf, import() |
| `$lib/office/xlsx/protection` | office | SheetAllow, cellProtectionReader, import(), sheetProtectionOf, workbookProtectionOf |
| `$lib/office/xlsx/read` | office | import(), sheetValues |
| `$lib/office/xlsx/ref` | office | XlsxRefError, cellKey, import() |
| `$lib/office/xlsx/rich-text` | office | import(), richCells |
| `$lib/office/xlsx/rows-cols` | office | import(), outlineOf |
| `$lib/office/xlsx/rules-choices` | office | CFVO_KINDS, CF_OPERATORS, CF_TYPES, ERROR_STYLES, ICON_SET_NAMES, TIME_PERIODS, VALIDATION_OPERATORS, VALIDATION_TYPES |
| `$lib/office/xlsx/sheet-tabs` | office | import(), sheetTabColor |
| `$lib/office/xlsx/style-choices` | office | BORDER_PRESETS, BORDER_STYLES, HORIZONTAL, VERTICAL |
| `$lib/office/xlsx/tables` | office | import(), readSheetTables |
| `$lib/office/xlsx/test-utils/build-xlsx` † | test-kernel | budgetBook, buildXlsx, fml, num, row, str |
| `$lib/office/xlsx/test-utils/chart-fixtures` † | test-kernel | salesBook |
| `$lib/office/xlsx/test-utils/drawing-fixtures` † | test-kernel | commentBook, pictureBook, png |
| `$lib/office/xlsx/test-utils/legacy-fixtures` † | test-kernel | odsBook, xlsBook |
| `$lib/office/xlsx/threads` | office | MEMBER_PROVIDER, Member, readPersons, readThreads |
| `$lib/office/xlsx/validation` | office | ValidationRule, import(), validationsOf |
| `$lib/office/xlsx/workbook` | office | Workbook, XlsxError, import(), openWorkbook |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/ports/drive` | ports/embeds | DriveFilesPort, DriveLiveSideArea, DriveSideArea, DriveSideFileStore, DriveSideFilesPort, DriveSourceWriterPort |
| `$lib/presence/company-presence.svelte` | presence/push/voice | CompanyPresence, getCompanyPresence |
| `$lib/presence/focus.svelte` | presence/push/voice | declarePresenceFocus |
| `$lib/presence/presence-stack.svelte` | presence/push/voice | default |
| `$lib/server/access` | auth/principals/members | Access, AccessStore, Grant, createAccess, import() |
| `$lib/server/access/db-store` | auth/principals/members | import() |
| `$lib/server/access/memory-store` † | test-kernel | memoryAccessStore |
| `$lib/server/access/service` | auth/principals/members | AccessAudit, subjectKey |
| `$lib/server/auth/capabilities` | auth/principals/members | roleCan |
| `$lib/server/auth/roles` | auth/principals/members | MemberRole, isAdminRole |
| `$lib/server/auth/user-role` | auth/principals/members | getUserRole, import() |
| `$lib/server/boot` | events/jobs/lifecycle | appKernel |
| `$lib/server/brain/intake/backfill` | brain/memory | provideBrainBackfill |
| `$lib/server/brain/intake/reconcile` | brain/memory | DesiredSource, ReconcileResult, import() |
| `$lib/server/brain/intake/test-intake` † | test-kernel | memoryIntake |
| `$lib/server/brain/intake/types` | brain/memory | BrainAudience, BrainItem, parseBrainItemReport |
| `$lib/server/browser/executable` | ee/substrate/infra | BrowserProbe, import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/drive.schema` | module-schema (R4) | driveEditLock, driveFile, driveFolder, driveRevision, driveRevisionOff, driveSourceItems, import() |
| `$lib/server/db/sheet-live.schema` | module-schema (R4) | sheetLiveEntry, sheetLivePeer, sheetLiveSession |
| `$lib/server/decisions/decide` | decisions (Jev) | import() |
| `$lib/server/decisions/kind` | decisions (Jev) | defineDecisionKind |
| `$lib/server/decisions/live` | decisions (Jev) | import() |
| `$lib/server/drive-files/limits` | drive files | formatBytes, resolveMaxUploadBytes |
| `$lib/server/drive-files/live-storage` | drive files | DriveStorageAdmin, createDriveStorageAdmin, import(), liveAreaBlobStore, liveDriveBlobStore |
| `$lib/server/drive-files/s3-store` † | drive files | memoryObjectStore |
| `$lib/server/drive-files/storage` | drive files | BlobStore, STAGING_DIR, StagedBlob, StagingBlobStore, diskBlobStore, driveBlobKey, import(), resolveDriveStorageDir, sealPlainBlobs, sha256Hex |
| `$lib/server/drive-files/storage-config` | drive files | memoryDriveStorageRepo, parseS3Settings, s3SettingsInput |
| `$lib/server/drive-files/view-token` | drive files | ViewScope |
| `$lib/server/drive-view` | drive files | driveViewHeaders, driveViewScope, driveViewUrl, import() |
| `$lib/server/ee/client` | ee/substrate/infra | EeClient, EeTransport, PREVIEW_BUSY, PreviewBusyError, PreviewView, SubstrateError, SubstrateUnavailableError |
| `$lib/server/ee/human` | ee/substrate/infra | requireHuman |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/http/body-deadline` | tool/errors/http |  |
| `$lib/server/job-queue/constants` | events/jobs/lifecycle | DRIVE_MEMORY_REINDEX_JOB |
| `$lib/server/job-queue/enqueue` | events/jobs/lifecycle | EnqueueUserJobInput, import() |
| `$lib/server/job-queue/module-jobs` | events/jobs/lifecycle | ModuleJob, provideModuleJobHandler, runModuleJob |
| `$lib/server/job-queue/module-ticks` | events/jobs/lifecycle | provideModuleTick |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/embedding` | llm gateway | import() |
| `$lib/server/llm/errors` | llm gateway | LlmHttpError, LlmNotConfiguredError, isLlmHttpError, isLlmNotConfiguredError |
| `$lib/server/llm/llm-client` | llm gateway | ChatAttachment, ChatMessage, import() |
| `$lib/server/llm/output-language` | i18n | import() |
| `$lib/server/llm/user-language` | i18n | import() |
| `$lib/server/llm/vision` | llm gateway | VisionReadError, detectImageMime, import(), isPdfBytes, llmLookAt |
| `$lib/server/members/account-of` | auth/principals/members | import() |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/members/groups-db-store` | auth/principals/members | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent, import() |
| `$lib/server/shutdown` | events/jobs/lifecycle | import() |
| `$lib/server/text-files/service` | brain/memory | import() |
| `$lib/shell/title` | ui kit | docTitle |
| `$lib/table/sort` | ui kit | SortState, nextSort, sortRows |
| `$lib/table/sortable-head.svelte` | ui kit | default |
| `$lib/test/company-presence-double` † | test-kernel | companyWith, onItem |

### email — 238 files, 70 specifiers (62 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | enhance |
| `$env/dynamic/private` | ee/substrate/infra | import() |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/components/brain-note.svelte` | feature UI in core | default |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/textarea` | ui kit | Textarea |
| `$lib/domains/contract` | module code still in core $lib | BoughtDomain |
| `$lib/domains/hostname` | module code still in core $lib | isHostname |
| `$lib/errors/agent-report` | tool/errors/http | AgentReport |
| `$lib/kernel/approvals` † | approvals | InMemoryApprovalStore, StaticApprovalPolicy |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | import() |
| `$lib/kernel/db-stores` | data/db | DbHandle |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/event-catalog` | events/jobs/lifecycle | CoreEventType |
| `$lib/kernel/events` | events/jobs/lifecycle | InMemoryEventSink, KernelEvent, import() |
| `$lib/kernel/module-host/db-stores` | data/db | dbEventFeed |
| `$lib/kernel/modules` | types/context/manifest | InMemoryActivationStore, ModuleManifest, ModuleRegistry |
| `$lib/kernel/principals` | auth/principals/members | isDirectHuman |
| `$lib/kernel/registry` † | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/kernel/wiring` † | types/context/manifest | registerModuleTools |
| `$lib/module-host/ports` | ports/embeds | getPort |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/ports/drive` | ports/embeds | DriveSideFileStore, DriveSideFilesPort |
| `$lib/server/auth/user-role` | auth/principals/members | MemberRole, import() |
| `$lib/server/boot` | events/jobs/lifecycle | import() |
| `$lib/server/brain/intake/port` † | brain/memory | reportToBrain |
| `$lib/server/brain/intake/types` † | brain/memory | BrainAudience |
| `$lib/server/brain/wiki/markdown` † | brain/memory | renderPage |
| `$lib/server/brain/wiki/read` | brain/memory | wikiRead |
| `$lib/server/brain/wiki/search` | brain/memory | wikiSearch |
| `$lib/server/brain/wiki/store` † | brain/memory | writePage |
| `$lib/server/crypto/envelope` | data/db | decryptEnvelope, encryptEnvelope |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/auth-db` | data/db | import() |
| `$lib/server/db/auth.schema` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/email-campaigns.schema` | module-schema (R4) | CampaignOrigin, CampaignStatus, RECIPIENT_STATUSES, RecipientStatus, mailCampaignLists, mailCampaignRecipients, mailCampaigns |
| `$lib/server/db/email-contacts.schema` | module-schema (R4) | CONTACT_STATUSES, ContactStatus, FlowLogEvent, FlowStatus, UnsubscribeReason, mailContactLists, mailContacts, mailFlowEnrollments, mailFlowLog, mailFlows |
| `$lib/server/db/email-design.schema` | module-schema (R4) | MAIL_ASSET_KINDS, MailAssetKind, MailDesignProposal, mailAssets, mailDesign, mailSections |
| `$lib/server/db/email.schema` | module-schema (R4) | LAYOUT_FORMATS, LayoutFormat, MailSource, MessageAttachment, MessageRecipients, SUPPRESSION_REASONS, SuppressionReason, TEMPLATE_FORMATS, TemplateFormat, WEBHOOK_CALL_STATUSES, WebhookCallStatus, WebhookEndpointStatus, mailDomains, mailJobs, mailLayouts, mailMessageEvents, mailMessages, mailQueueState, mailReputationChecks, mailReputationLedger, mailReputationResets, mailSenders, mailSuppressions, mailTemplates, mailWebhookBusCursor, mailWebhookCalls, mailWebhookEndpoints, mailWebhookOutbox |
| `$lib/server/db/execute-rows` | data/db | rowsFromDbExecute |
| `$lib/server/db/inbox.schema` | data/db | inboxAttachments, inboxDraftAttachments, inboxDrafts, inboxLabels, inboxMessageLabels, inboxMessages, inboxTodos, inboxTriage, mailboxAddresses, mailboxCatchAlls, mailboxes |
| `$lib/server/db/mail-fake.schema` | data/db | mailFakeIdentities, mailFakeSent |
| `$lib/server/db/owlery.schema` | module-schema (R4) | EventsStatus, managedMailSender, owlerySettings |
| `$lib/server/db/schema` † | data/db | * (ns) |
| `$lib/server/decisions/decide` | decisions (Jev) | import() |
| `$lib/server/decisions/kind` | decisions (Jev) | AnyDecisionKind, defineDecisionKind, import() |
| `$lib/server/domains/client` | ee/substrate/infra | import() |
| `$lib/server/domains/env` | ee/substrate/infra | import() |
| `$lib/server/ee/hosted-address` | ee/substrate/infra | import() |
| `$lib/server/env/private-env` | ee/substrate/infra | env |
| `$lib/server/job-queue/enqueue` | events/jobs/lifecycle | import() |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/embedding` | llm gateway | import() |
| `$lib/server/llm/errors` | llm gateway | LlmDailyCapError, LlmNotConfiguredError, isLlmNotConfiguredError |
| `$lib/server/llm/llm-client` | llm gateway | ChatMessage, import() |
| `$lib/server/llm/output-language` | i18n | assertOutputScript, outputLanguageInstruction |
| `$lib/server/mail` | mail | import() |
| `$lib/server/mail/company-mail` | mail | CompanyMail, MailNotConfiguredError, MailSetupError, SaveMailSettingsInput, SendMailInput, SendMailResult, SenderNotVerifiedError, import() |
| `$lib/server/mail/managed-config` | mail | ManagedMailConfig |
| `$lib/server/mail/managed-env` | mail | managedMailFromEnv |
| `$lib/server/members` | auth/principals/members | import() |
| `$lib/server/members/language-db` | i18n | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/server/overview/sources` | brain/memory | import() |
| `$lib/server/web/fetch-page` | ee/substrate/infra | import() |

### members — 3 files, 17 specifiers (16 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/profile/profile` | auth/principals/members | normalizeProfileNames |
| `$lib/server/auth/backup-email` | auth/principals/members | BackupEmailDeps, import(), memoryBackupEmailStore |
| `$lib/server/auth/backup-email-live` | auth/principals/members | import() |
| `$lib/server/members` | auth/principals/members | import() |
| `$lib/server/members/appearance` | auth/principals/members | AppearanceDeps, import() |
| `$lib/server/members/groups` | auth/principals/members | GroupDeps, import(), memoryGroupStore |
| `$lib/server/members/language` | i18n | LanguageDeps, import(), memoryLanguageStore |
| `$lib/server/members/language-db` | i18n | import() |
| `$lib/server/members/memory-store` † | test-kernel | memoryStore |
| `$lib/server/members/open-join` | auth/principals/members | OpenJoinDeps, import(), memoryOpenJoinStore |
| `$lib/server/members/service` | auth/principals/members | Actor, MemberDeps, import() |
| `$lib/server/onboarding/welcome` | ee/substrate/infra | import() |
| `$lib/server/profile/avatar` | auth/principals/members | import() |
| `$lib/server/profile/service` | auth/principals/members | import() |

### memory — 47 files, 107 specifiers (103 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | coworkerPrincipal, isViaBrain |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/memory/brain-intake` | brain/memory | BRAIN_INTAKE_LIMIT, BRAIN_INTAKE_MAX_LIMIT, BrainIntake, intakeItemHref |
| `$lib/memory/brain-knows` | brain/memory | BRAIN_KNOWS_LIMIT, brainKnowsIndexState, brainKnowsSource |
| `$lib/memory/brain-patterns/view` | brain/memory | BrainPatternsView |
| `$lib/memory/lightning` | brain/memory | LIGHTNING_ALL_ANSWERS, LIGHTNING_KINDS, LightningView |
| `$lib/module-host/ports` | ports/embeds | bindPortActivations, clearPorts, import(), providePort |
| `$lib/ports/coworkers` | ports/embeds | CoworkerView, CoworkersDirectoryPort |
| `$lib/profile/profile` | auth/principals/members | import() |
| `$lib/server/activity/trace-context` | events/jobs/lifecycle | import() |
| `$lib/server/agents/assign-thought` | agent runtime | import() |
| `$lib/server/agents/service` | agent runtime | import() |
| `$lib/server/auth/user-role` | auth/principals/members | import() |
| `$lib/server/boot` | events/jobs/lifecycle | import() |
| `$lib/server/brain/graph/dedupe` | brain/memory | DedupePair |
| `$lib/server/brain/graph/dedupe-live` | brain/memory | import() |
| `$lib/server/brain/graph/dedupe-store` | brain/memory | import() |
| `$lib/server/brain/graph/kinds` | brain/memory | BRAIN_ENTITY_KINDS |
| `$lib/server/brain/graph/live` | brain/memory | import() |
| `$lib/server/brain/graph/read` | brain/memory | EntityDetail, EntitySummary, import() |
| `$lib/server/brain/graph/search` | brain/memory | CompanyEvidence, import() |
| `$lib/server/brain/graph/store` | brain/memory | MergeResult |
| `$lib/server/brain/intake/backfill` | brain/memory | import() |
| `$lib/server/brain/intake/port` | brain/memory | import() |
| `$lib/server/brain/intake/store` | brain/memory | import() |
| `$lib/server/brain/intake/types` | brain/memory | BRAIN_CONSUMERS, BrainConsumer, BrainConsumerRate, BrainFailedItem, BrainIntakeStatusRow, BrainItem, BrainItemReport, BrainMetaLevel, BrainQueueItem, parseBrainItemReport |
| `$lib/server/brain/overview` | brain/memory | BrainEmbeddingMap, BrainGraphMap, BrainOverview, import() |
| `$lib/server/brain/wiki/correct` | brain/memory | import() |
| `$lib/server/brain/wiki/file-answer` | brain/memory | WikiFileInput, WikiFileResult, import() |
| `$lib/server/brain/wiki/live` | brain/memory | import() |
| `$lib/server/brain/wiki/read` | brain/memory | import() |
| `$lib/server/brain/wiki/search` | brain/memory | WikiSearchHit, import() |
| `$lib/server/brain/wiki/store` | brain/memory | import() |
| `$lib/server/brain/wiki/types` | brain/memory | WIKI_PAGE_KINDS, WikiIndex, WikiLogLine, WikiPageKind, WikiReadPage, WikiRevisionView |
| `$lib/server/capture/load-recent-capture-thoughts` | brain/memory | RecentCaptureThoughtsPayload, import() |
| `$lib/server/capture/queue-capture` | brain/memory | import() |
| `$lib/server/capture/service` | brain/memory | import() |
| `$lib/server/consolidation/repair-entity-relations` | brain/memory | import() |
| `$lib/server/datetime/parse-iso` | tool/errors/http | import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/brain.schema` | data/db | import() |
| `$lib/server/db/company-graph.schema` | data/db | BrainDedupeStatus |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/schema` | data/db | import() |
| `$lib/server/decisions/decide` | decisions (Jev) | DecisionResult, import() |
| `$lib/server/decisions/kind` | decisions (Jev) | defineDecisionKind |
| `$lib/server/decisions/live` | decisions (Jev) | import() |
| `$lib/server/graph/run-graph-rearrange` | brain/memory | import() |
| `$lib/server/grounding/constants` | brain/memory | import() |
| `$lib/server/grounding/profile` | brain/memory | import() |
| `$lib/server/grounding/push-throttle` | brain/memory | import() |
| `$lib/server/grounding/question-due` | brain/memory | import() |
| `$lib/server/grounding/relevance-answer` | brain/memory | import() |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/llm-client` | llm gateway | ChatMessage, import() |
| `$lib/server/mcp/tools` | agent runtime | import() |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/members/language-db` | i18n | import() |
| `$lib/server/memory/assign-thought-project` | brain/memory | import() |
| `$lib/server/memory/assigned-tasks/live` | brain/memory | import() |
| `$lib/server/memory/assigned-tasks/memory-store` † | test-kernel | memoryAssignedTaskStore |
| `$lib/server/memory/assigned-tasks/service` | brain/memory | AssignedTaskDeps, AssignedTaskView, TaskActor, import() |
| `$lib/server/memory/brain-intake` | brain/memory | import() |
| `$lib/server/memory/brain-intake-store` | brain/memory | import() |
| `$lib/server/memory/brain-patterns/service` | brain/memory | import() |
| `$lib/server/memory/brain-patterns/store` | brain/memory | import() |
| `$lib/server/memory/canonical-entity-admin` | brain/memory | import() |
| `$lib/server/memory/company-projects` | brain/memory | CompanyProjects |
| `$lib/server/memory/company-projects-live` | brain/memory | import() |
| `$lib/server/memory/company-roadmap` | brain/memory | import() |
| `$lib/server/memory/coworker-authorship` | brain/memory | coworkerAuthorship |
| `$lib/server/memory/create-user-project` | brain/memory | import() |
| `$lib/server/memory/delete-thought` | brain/memory | import() |
| `$lib/server/memory/handover/live` | brain/memory | import() |
| `$lib/server/memory/handover/memory-store` † | test-kernel | memoryHandoverStore |
| `$lib/server/memory/handover/service` | brain/memory | HandoverActor, HandoverDeps, HandoverEntryView, HandoverError, HandoverView, SENTENCE_MAX, addEntry, createHandover, getHandover, import(), updateEntry |
| `$lib/server/memory/handover/store` | brain/memory | HANDOVER_STATUSES, HandoverStatus, topicKey |
| `$lib/server/memory/lifecycle` | brain/memory | import() |
| `$lib/server/memory/lightning/service` | brain/memory | import() |
| `$lib/server/memory/lightning/store` | brain/memory | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/memory/memory-read-only` | brain/memory | import() |
| `$lib/server/memory/own-tasks` | brain/memory | OwnTaskService, OwnTaskView, import() |
| `$lib/server/memory/project-focus` | brain/memory | MemberNextActions, import() |
| `$lib/server/memory/project-list` | brain/memory | import() |
| `$lib/server/memory/project-next-action` | brain/memory | import() |
| `$lib/server/memory/project-review` | brain/memory | import() |
| `$lib/server/memory/project-task-sequence` | brain/memory | import() |
| `$lib/server/memory/project-timeline` | brain/memory | import() |
| `$lib/server/memory/reminders/live` | brain/memory | import() |
| `$lib/server/memory/reminders/memory-store` † | test-kernel | memoryReminderStore |
| `$lib/server/memory/reminders/service` | brain/memory | ReminderActor, ReminderDeps, ReminderView, import() |
| `$lib/server/memory/team-overview` | brain/memory | TEAM_DAYS_DEFAULT, TEAM_DAYS_MAX, TeamMemberKind, TeamOverview, TeamRow, bucketPerDay, rankTeam, topProjectsOf, windowDays, windowStart |
| `$lib/server/memory/team-questions/live` | brain/memory | import() |
| `$lib/server/memory/team-questions/memory-store` † | test-kernel | memoryTeamQuestionStore |
| `$lib/server/memory/team-questions/service` | brain/memory | QuestionActor, TeamQuestionDeps, TeamQuestionView, import() |
| `$lib/server/memory/temporal-event-service` | brain/memory | import() |
| `$lib/server/memory/thought-category` | brain/memory | import() |
| `$lib/server/memory/thought-detail` | brain/memory | import() |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/server/scheduled-tasks/constants` | events/jobs/lifecycle | import() |
| `$lib/server/scheduled-tasks/run-now` | events/jobs/lifecycle | import() |
| `$lib/server/scheduled-tasks/service` | events/jobs/lifecycle | import() |
| `$lib/server/tasks/closures` | brain/memory | ApplauseDeps, ClosureCount, ClosureDay, import() |
| `$lib/server/text-files/service` | brain/memory | import() |

### messages — 124 files, 85 specifiers (81 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/navigation` | ui kit | replaceState |
| `$app/paths` | ui kit | resolve |
| `$app/state` | ui kit | page |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/calls/call-button.svelte` | module code still in core $lib | default |
| `$lib/calls/client` | module code still in core $lib | callsClient |
| `$lib/calls/format` | module code still in core $lib | callLineLabel |
| `$lib/calls/live-calls.svelte` | module code still in core $lib | getLiveCalls |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/keys/enter-sends` | ui kit | isSendKey |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/dialog` | ui kit | * (ns) |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/label` | ui kit | Label |
| `$lib/components/user-avatar.svelte` | ui kit | default |
| `$lib/coworkers/ai-mark.svelte` | module code still in core $lib | default |
| `$lib/coworkers/coworker-profile-panel.svelte` | module code still in core $lib | default |
| `$lib/coworkers/handle` | module code still in core $lib | coworkerEmail, mentionHandleOf, mentionNamesOf |
| `$lib/errors/agent-report` | tool/errors/http | ShownError, shownErrorOf |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | import() |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/event-catalog` | events/jobs/lifecycle | CoreEventType |
| `$lib/kernel/events` | events/jobs/lifecycle | import() |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | actsAsMember, coworkerPrincipal, delegatedPrincipal, isViaBrain |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor, ToolPrincipal |
| `$lib/members/former-member` | auth/principals/members | formerMemberLabel |
| `$lib/messages/composer` | module code still in core $lib | DriveFolderOption |
| `$lib/messages/emoji` | module code still in core $lib | isSingleEmoji |
| `$lib/messages/handles` | module code still in core $lib |  |
| `$lib/messages/presence` | module code still in core $lib | PresenceFrame, PresenceMap, PresenceView, applyPresence, presenceLabel, presenceOf |
| `$lib/messages/presence-dot.svelte` | module code still in core $lib | default |
| `$lib/messages/quote` | module code still in core $lib | ReplyQuote, attachmentMarker, quoteSnippet |
| `$lib/messages/resumable-stream` | module code still in core $lib | ResumableStream |
| `$lib/messages/self-presence.svelte` | module code still in core $lib | getSelfPresence |
| `$lib/module-host/ports` | ports/embeds | getPort, onPortChange |
| `$lib/module-kit/types` | types/context/manifest | PageProps, PageServerLoad, RequestHandler |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/paraglide/runtime.js` | i18n | getLocale |
| `$lib/ports/coworkers` | ports/embeds | CoworkersPresencePort, PresenceBoard |
| `$lib/ports/messages` | ports/embeds | AttachmentDto, CallOutcome, CallSummary, Conversation, ConversationSummary, CoworkerPresencePort, CoworkerPresenceStatus, Mention, Message, MessageDto, MessagePage, MessagesCallContexts, MessagesCallLog, MessagesChat, MessagesLive, Person, SentBy, StreamFrame, TypingBoardPort, TypingEntry, TypingFrame |
| `$lib/presence/company-presence.svelte` | presence/push/voice | CompanyPresence, getCompanyPresence |
| `$lib/presence/focus.svelte` | presence/push/voice | getPresenceFocus |
| `$lib/presence/presence-stack.svelte` | presence/push/voice | default, stackWidth |
| `$lib/presence/where` | presence/push/voice | WhereItem, WhereReport, WhereView, parseWhereReport |
| `$lib/profile/profile` | auth/principals/members | import() |
| `$lib/pwa/badge` | presence/push/voice | syncAppBadge, totalUnread |
| `$lib/pwa/notifications-banner.svelte` | presence/push/voice | default |
| `$lib/server/access` | auth/principals/members | Access, import() |
| `$lib/server/access/db-store` | auth/principals/members | import() |
| `$lib/server/access/memory-store` † | test-kernel | memoryAccessStore |
| `$lib/server/access/service` † | auth/principals/members | createAccess |
| `$lib/server/auth/user-role` | auth/principals/members | import() |
| `$lib/server/boot` | events/jobs/lifecycle | import() |
| `$lib/server/brain/intake/backfill` | brain/memory | provideBrainBackfill |
| `$lib/server/brain/intake/reconcile` | brain/memory | DesiredSource, ReconcileDeps, ReconcileResult, import() |
| `$lib/server/brain/intake/test-intake` † | test-kernel | memoryIntake |
| `$lib/server/brain/intake/types` | brain/memory | BrainAudience, BrainItem, parseBrainItemReport |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/messages.schema` | module-schema (R4) | messageAttachments, messageConversationMembers, messageConversations, messageDriveFolders, messageEmbeddings, messageEvents, messageMentions, messageReactions, messages |
| `$lib/server/drive-files/limits` | drive files | resolveMaxUploadBytes |
| `$lib/server/drive-files/port` | drive files | import() |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/http/body-deadline` | tool/errors/http | RequestBodyStalledError, readBodyWithIdleDeadline, requestBodyStalledResponse |
| `$lib/server/images/chat-image` | presence/push/voice | MAX_CHAT_IMAGE_UPLOAD_BYTES, chatImageTooLargeMessage, compressChatImage, isCompressibleChatImage |
| `$lib/server/job-queue/module-ticks` | events/jobs/lifecycle | provideModuleTick |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/embedding` | llm gateway | import() |
| `$lib/server/llm/llm-client` | llm gateway | import() |
| `$lib/server/llm/output-language` | i18n | assertSourceScripts, import() |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/members/former` | auth/principals/members | import() |
| `$lib/server/members/groups-db-store` | auth/principals/members | import() |
| `$lib/server/memory/team-questions/service` | brain/memory | TeamQuestionError |
| `$lib/server/presence` | presence/push/voice | import() |
| `$lib/server/presence/tracker` | presence/push/voice | HEARTBEAT_STATES, HeartbeatState, Presence, PresenceTracker |
| `$lib/server/push/person` | presence/push/voice | import() |
| `$lib/server/tasks/closures` | brain/memory | import() |
| `$lib/shell/title` | ui kit | docTitle |
| `$lib/test/company-presence-double` † | test-kernel | companyWith, onItem |
| `$lib/voice/dictation-field.svelte` | presence/push/voice | default |
| `$lib/voice/transcribe-voice-clip` | presence/push/voice | appendVoiceTranscript |
| `$lib/voice/voice-dictation.svelte` | presence/push/voice | default |
| `$lib/voice/voice-message` | presence/push/voice | VoiceRecording, formatVoiceTimer |

### module-hub — 24 files, 38 specifiers (37 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | enhance |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/components/page/page-frame.svelte` | ui kit | default |
| `$lib/components/page/page-header.svelte` | ui kit | default |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/modules` | types/context/manifest | InMemoryActivationStore, ModuleManifest |
| `$lib/kernel/registry` † | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor, ToolPrincipal |
| `$lib/module-hub/core-api-lock` | types/context/manifest | CORE_API_LOCK |
| `$lib/module-kit/types` | types/context/manifest | Actions, PageProps, PageServerLoad, RequestHandler |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/server/auth/user-role` | auth/principals/members | getUserRole, kernelRolesFor |
| `$lib/server/boot` | events/jobs/lifecycle | appKernel, import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/contribute.schema` | module-schema (R4) | hubInstalls |
| `$lib/server/db/module-hub.schema` | module-schema (R4) | ModuleSummaryDto, hubModuleRuns, hubModuleVersions, hubModules |
| `$lib/server/env/private-env` | ee/substrate/infra | env |
| `$lib/server/job-queue/constants` | events/jobs/lifecycle | MODULE_HUB_SUMMARY_JOB |
| `$lib/server/job-queue/enqueue` | events/jobs/lifecycle | import() |
| `$lib/server/job-queue/module-jobs` | events/jobs/lifecycle | provideModuleJobHandler |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/llm-client` | llm gateway | ChatMessage, import() |
| `$lib/server/llm/output-language` | i18n | OutputScriptError, assertOutputScript, outputLanguageInstruction |
| `$lib/server/llm/user-language` | i18n | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/module-hub/http` | ?? | authenticateHubInstall, hubErrorResponse |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/shell/title` | ui kit | docTitle |
| `$src:contracts/core-api-version` | types/context/manifest | CORE_API_VERSION |
| `$src:contracts/deprecations` | types/context/manifest | DEPRECATIONS |
| `$src:contracts/fixtures/module-hub-test-key` | test-kernel | TEST_ONLY_MODULE_HUB_ORIGIN, TEST_ONLY_MODULE_HUB_PRIVATE_KEY_PKCS8, TEST_ONLY_MODULE_HUB_PUBLIC_KEY_SPKI |
| `$src:contracts/module-bundle` | types/context/manifest | BUNDLE_LIMITS, BUNDLE_LOCKFILES, BundleEntry, BundleFile, ModuleBundleError, bundleFileText, createBundle, readBundle, sha256Hex |
| `$src:contracts/module-manifest` | types/context/manifest | MODULE_MANIFEST_FILE, ManifestProblem, ModuleManifestV1, canonicalManifestJson, manifestCatalogGaps, manifestSha256, parseModuleManifestYaml, safeParseModuleManifest, satisfiesCoreApi |
| `$src:contracts/module-receipt` | types/context/manifest | ModuleReceiptV1, signReceipt, verifyReceipt |
| `$src:contracts/module-workload` | types/context/manifest | ModuleRunState |
| `$src:scripts/oss-operator-secret-keys.mjs` | ee/substrate/infra | scanSecrets |
| `$src:src/lib/module-hub/contract` | types/context/manifest | HubModulePublishV1, HubProblem, HubRefusalAnswer, HubRunAnswer, MAX_PUBLISH_BODY_BYTES, MODULE_HUB_PATHS, bundleShaSchema, hubModulePublishV1, hubModuleRunV1 |

### orchestrator — 42 files, 31 specifiers (28 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/kernel/admin-tools` † | types/context/manifest | createAdminTools, kernelManifest |
| `$lib/kernel/agent` | agent runtime | AgentConfig |
| `$lib/kernel/agent-admin` | agent runtime | AGENT_ADMIN_MODULE_ID, agentAdminManifest, createAgentAdminTools |
| `$lib/kernel/agent-runtime` | agent runtime | AgentMetaTool, AgentRuntime, AgentRuntimeOptions, DispatchOptions |
| `$lib/kernel/approvals` † | approvals | InMemoryApprovalStore, StaticApprovalPolicy |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | KERNEL_EVENT_SOURCE, moduleSource |
| `$lib/kernel/engine` | agent runtime | EngineStreamSinks, EngineSurfaceEvent, LoopEngine |
| `$lib/kernel/engines/tool-error` | tool/errors/http | ToolErrorResult, approvalIdFromError, toolErrorResult |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/events` | events/jobs/lifecycle | EventSink, InMemoryEventSink, emitKernelEvent |
| `$lib/kernel/gateway` | agent runtime | AllowlistEntry, AllowlistStore, Brain, CHAT_GATEWAY_ALLOWLIST_TOOLS, CHAT_GATEWAY_MODULE_ID, SessionStore, TelegramSessionRef |
| `$lib/kernel/modules` | types/context/manifest | InMemoryActivationStore, ModuleManifest, ModuleRegistry |
| `$lib/kernel/playbook` | agent runtime | InMemoryJourneyStore, JourneyArtifact, JourneyArtifactPrincipal, JourneyRow, JourneySpec, JourneyState, JourneyStore, cloneJourneyState, initialJourneyState, isIdleJourney, isStaleJourney, journeyContextFor, journeyStepsCapturedIn, stripJourneyMarkers |
| `$lib/kernel/principals` | auth/principals/members | PersonDirectory, PersonRef, PrincipalStore, delegatedPrincipal, requirePerson |
| `$lib/kernel/registry` | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/kernel/vcs` † | ee/substrate/infra | VcsCommitter |
| `$lib/kernel/wiring` | types/context/manifest | WiredKernel, registerModuleTools |
| `$lib/server/crypto/tenant-encryption` | data/db | import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/schema` | data/db | LifecycleStatus, TaskKind, ontologyEntityKind, thought, thoughtEntity |
| `$lib/server/llm/errors` | llm gateway | LlmNotConfiguredError, isLlmNotConfiguredError |
| `$lib/server/llm/llm-client` | llm gateway | ChatAttachment |
| `$lib/server/llm/vision` | llm gateway | VisionReadError, detectImageMime, import(), isPdfBytes, llmLookAt |
| `$lib/server/llm/web-search` | llm gateway | import(), llmWebSearch |
| `$lib/server/memory/company-roadmap` | brain/memory | RoadmapOwnerMissingError, ensureRoadmapProject, roadmapOwnerId |
| `$lib/server/memory/lexical-text` | brain/memory | computeLexicalText |
| `$lib/server/tasks/closures` | brain/memory | import() |
| `$lib/server/web/fetch-page` | ee/substrate/infra | FetchedPage, WebFetchError, fetchPublicUrl, import() |
| `$lib/server/web/readable` | ee/substrate/infra | htmlToReadable |

### recap — 20 files, 22 specifiers (22 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/dashboard/sections` | module code still in core $lib | dashboardSectionHref |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | moduleSource |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/events` | events/jobs/lifecycle | emitKernelEvent |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/module-host/context` | types/context/manifest | OfficialModuleContext |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/ports/recap` | ports/embeds | RecapInbox |
| `$lib/server/auth/roles` | auth/principals/members | import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/auth-db` | data/db | import() |
| `$lib/server/db/auth.schema` | data/db | import() |
| `$lib/server/db/brain.schema` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/recap.schema` | module-schema (R4) | recapCompanySettings, recapDeliveries, recapMemberSettings |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/llm-client` | llm gateway | import() |
| `$lib/server/llm/output-language` | i18n | import() |
| `$lib/server/members/db-store` | auth/principals/members | import() |
| `$lib/server/members/language-db` | i18n | import() |
| `$lib/server/push/person` | presence/push/voice | import() |

### repos — 35 files, 44 specifiers (43 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | enhance |
| `$app/paths` | ui kit | resolve |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId, aiTaskOperation |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/page/page-frame.svelte` | ui kit | default |
| `$lib/components/page/section-header.svelte` | ui kit | default |
| `$lib/components/page/status-pill.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/label` | ui kit | Label |
| `$lib/errors/agent-report` | tool/errors/http | ErrorReport, shownErrorOf |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | import() |
| `$lib/kernel/events` | events/jobs/lifecycle | import() |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolDescriptor |
| `$lib/module-host/context` | types/context/manifest | OfficialModuleContext |
| `$lib/module-host/ports` † | ports/embeds | clearPorts, portAccess, providePort |
| `$lib/module-kit/types` | types/context/manifest | Actions, PageProps, PageServerLoad |
| `$lib/office/kinds` | office | OFFICE_MIME |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/ports/drive` | ports/embeds | DriveSourcePort, DriveSourceWriterPort |
| `$lib/ports/repos` | ports/embeds | ReposConnectedPort |
| `$lib/server/auth/user-role` | auth/principals/members | isUserAdmin |
| `$lib/server/boot` | events/jobs/lifecycle | appKernel |
| `$lib/server/crypto/envelope` | data/db | decryptEnvelope, encryptEnvelope |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/repos.schema` | module-schema (R4) | repoSourceFiles, repoSourceTokens, repoSources |
| `$lib/server/env/private-env` | ee/substrate/infra | env |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/github/git` | ee/substrate/infra | gitBlobSha, verifyGitBlobSha |
| `$lib/server/github/tar` | ee/substrate/infra | TarEntry, TarHeader, readTarGz |
| `$lib/server/github/token` | ee/substrate/infra | createGitHubTokenClient, sweepTarballs |
| `$lib/server/github/token-client` | ee/substrate/infra | Conditional, GitHubTokenClient, GitHubTokenError, GitHubTokenErrorKind, RateBudget, TokenBranch, TokenCommit, TokenCompare, TokenIdentity, TokenPermission, TokenPull, TokenRepo, TokenTreeMode |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/errors` | llm gateway | LlmHttpError, LlmNotConfiguredError, isLlmHttpError, isLlmNotConfiguredError |
| `$lib/server/llm/llm-client` | llm gateway | ChatMessage, import() |
| `$lib/server/llm/output-language` | i18n | OutputScriptError, assertOutputScript, outputLanguageInstruction |
| `$lib/server/llm/user-language` | i18n | import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/observability/redact-for-log` | tool/errors/http | redactForLog |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/server/plugins/background` | events/jobs/lifecycle | pluginOn |
| `$lib/shell/title` | ui kit | docTitle |

### search-console — 31 files, 19 specifiers (15 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | enhance |
| `$app/state` | ui kit | page |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/kernel/errors` | tool/errors/http | KernelError, KernelErrorCode |
| `$lib/kernel/manifest-schema` † | types/context/manifest | manifestSchema |
| `$lib/kernel/modules` | types/context/manifest | InMemoryActivationStore, ModuleManifest, ModuleRegistry |
| `$lib/kernel/registry` † | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/module-host/context` | types/context/manifest | OfficialModuleContext |
| `$lib/module-host/migrations` † | types/context/manifest | applyModuleMigrations, readModuleMigrations |
| `$lib/module-kit/types` | types/context/manifest | Actions, PageProps, PageServerLoad |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/server/auth/user-role` | auth/principals/members | getUserRole, isAdminRole, kernelRolesFor |
| `$lib/server/boot` | events/jobs/lifecycle | appKernel |
| `$lib/server/errors/report` | tool/errors/http | errorReport |
| `$lib/server/module-db` † | data/db | ModuleDatabases, ModuleDbInfo, dropModuleDb |
| `$lib/server/oauth` | oauth | OAuthClient, OAuthError, OAuthGrant |
| `$lib/shell/title` | ui kit | docTitle |

### trace-hub — 8 files, 8 specifiers (8 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolDescriptor |
| `$lib/server/boot` | events/jobs/lifecycle | import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/traces.schema` | module-schema (R4) | hubTraceBatches, hubTraceSpans |
| `$lib/traces/enums` | module code still in core $lib | SPAN_KINDS, SPAN_OUTCOMES |
| `$lib/traces/payload` | module code still in core $lib | HubSpanV1, hubTraceBatchV1, toHubSpansV1 |

### traces — 26 files, 28 specifiers (28 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | enhance |
| `$app/paths` | ui kit | resolve |
| `$lib/app-version` | ee/substrate/infra | APP_VERSION |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/ui/button` | ui kit | Button |
| `$lib/errors/agent-report` | tool/errors/http | AgentReport |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/modules` | types/context/manifest | ModuleManifest |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/module-kit/types` | types/context/manifest | Actions, PageProps, PageServerLoad |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/server/auth/require-capability` | auth/principals/members | requireCapability |
| `$lib/server/auth/user-role` | auth/principals/members | getUserRole, import() |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/traces.schema` | module-schema (R4) | traceBatch, traceExportCursor, traceShareSettings, traceValueVerdict |
| `$lib/server/decisions/decide` | decisions (Jev) | import() |
| `$lib/server/decisions/kind` | decisions (Jev) | DecisionKindDef, defineDecisionKind |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/job-queue/module-ticks` | events/jobs/lifecycle | provideModuleTick |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/org/person-run` | ee/substrate/infra | PersonRunner, personRun |
| `$lib/server/traces/contribute-hub` | module code still in core $lib | import() |
| `$lib/server/traces/upgrades` | module code still in core $lib | import() |
| `$lib/shell/title` | ui kit | docTitle |
| `$lib/traces/enums` | module code still in core $lib | CORE_TOOL_NAMES, OPEN_VALUE_SHAPES, OpenField |
| `$lib/traces/payload` | module code still in core $lib | HUB_SPAN_KEYS, MAX_SPANS_PER_BATCH, TraceCursor, TraceSourceRow, ValueVerdicts, Withheld, hubTraceBatchV1, toHubSpansV1 |
| `$lib/traces/transport` | module code still in core $lib | TraceHub, TraceHubResponse |

### website — 119 files, 91 specifiers (86 in production code)

| specifier | group | named exports used |
|---|---|---|
| `$app/forms` | ui kit | enhance |
| `$app/navigation` | ui kit | invalidateAll |
| `$app/paths` | ui kit | resolve |
| `$app/state` | ui kit | page |
| `$env/dynamic/private` | ee/substrate/infra | import() |
| `$lib/ai-usage/tasks` | llm gateway | AiTaskId |
| `$lib/brand-theme/tint` | module code still in core $lib | grayscaleTint |
| `$lib/brand-theme/water-flow.svelte` | module code still in core $lib | default |
| `$lib/components/add-app-dialog.svelte` | feature UI in core | default |
| `$lib/components/app-card.svelte` | feature UI in core | default |
| `$lib/components/app-status-dot.svelte` | feature UI in core | default |
| `$lib/components/domains/host-addresses.svelte` | feature UI in core | default |
| `$lib/components/email/copy-button.svelte` | feature UI in core | default |
| `$lib/components/error-notice.svelte` | ui kit | default |
| `$lib/components/github-app-connect.svelte` | feature UI in core | default |
| `$lib/components/page/page-frame.svelte` | ui kit | default |
| `$lib/components/page/page-header.svelte` | ui kit | default |
| `$lib/components/page/public-surface.svelte` | ui kit | default |
| `$lib/components/page/section-header.svelte` | ui kit | default |
| `$lib/components/ui/alert` | ui kit | * (ns) |
| `$lib/components/ui/alert-dialog` | ui kit | * (ns) |
| `$lib/components/ui/badge` | ui kit | Badge |
| `$lib/components/ui/button` | ui kit | Button, buttonVariants |
| `$lib/components/ui/card` | ui kit | * (ns) |
| `$lib/components/ui/input` | ui kit | Input |
| `$lib/components/ui/label` | ui kit | Label |
| `$lib/components/ui/radio-group` | ui kit | RadioGroup, RadioGroupItem |
| `$lib/components/ui/select` | ui kit | * (ns) |
| `$lib/components/ui/switch` | ui kit | Switch |
| `$lib/domains/host-status` | module code still in core $lib | Address, hostReadiness |
| `$lib/domains/hostname` | module code still in core $lib | hostnameSchema |
| `$lib/domains/list` | module code still in core $lib | DomainsList |
| `$lib/errors/agent-report` | tool/errors/http | AgentReport, ErrorReport, ShownError, shownErrorOf |
| `$lib/kernel/approvals` † | approvals | InMemoryApprovalModeStore, InMemoryApprovalStore, ModeAwareApprovalPolicy, StaticApprovalPolicy |
| `$lib/kernel/cloudevents` | events/jobs/lifecycle | moduleSource |
| `$lib/kernel/db-stores` | data/db | DbHandle |
| `$lib/kernel/errors` | tool/errors/http | KernelError |
| `$lib/kernel/events` | events/jobs/lifecycle | EventSink, InMemoryEventSink, KernelEvent, emitKernelEvent |
| `$lib/kernel/modules` | types/context/manifest | InMemoryActivationStore, ModuleManifest |
| `$lib/kernel/principals` | auth/principals/members | delegatedPrincipal, isDirectHuman, isViaBrain, principalRef |
| `$lib/kernel/registry` † | types/context/manifest | KernelRegistry |
| `$lib/kernel/types` | types/context/manifest | ToolContext, ToolDescriptor |
| `$lib/kernel/vcs` † | ee/substrate/infra | VcsCommitter |
| `$lib/module-kit/types` | types/context/manifest | Actions, LayoutServerLoad, PageProps, PageServerLoad, RequestHandler |
| `$lib/paraglide/messages.js` | i18n | m |
| `$lib/paraglide/runtime.js` | i18n | getLocale |
| `$lib/server/activity/kernel-events` | events/jobs/lifecycle | listKernelEvents |
| `$lib/server/api-keys/api-key-utils` | auth/principals/members | import() |
| `$lib/server/auth/require-admin` | auth/principals/members | import(), requireAdmin |
| `$lib/server/auth/user-role` | auth/principals/members | import(), isUserAdmin |
| `$lib/server/boot` | events/jobs/lifecycle | appKernel, import() |
| `$lib/server/brain/intake/backfill` | brain/memory | provideBrainBackfill |
| `$lib/server/brain/intake/port` | brain/memory | import() |
| `$lib/server/brain/intake/store` | brain/memory | import() |
| `$lib/server/brain/intake/types` | brain/memory | BrainItemReport, parseBrainItemReport |
| `$lib/server/brand-theme/active-visual-set` | module code still in core $lib | findActiveVisualTokens |
| `$lib/server/crypto/envelope` | data/db | decryptEnvelope, encryptEnvelope |
| `$lib/server/db` | data/db | import() |
| `$lib/server/db/context` | data/db | AppDatabase |
| `$lib/server/db/github.schema` | data/db | githubAppLinks, githubConnectedRepos, githubConnection |
| `$lib/server/db/pool-gate` | data/db | PoolStats |
| `$lib/server/db/schema` | data/db | import() |
| `$lib/server/db/website-services.schema` | module-schema (R4) | websiteServices |
| `$lib/server/db/website.schema` | module-schema (R4) | websiteContact, websiteContent |
| `$lib/server/decisions/decide` | decisions (Jev) | DecideOptions, DecisionResult, decide, import() |
| `$lib/server/decisions/kind` | decisions (Jev) | defineDecisionKind |
| `$lib/server/decisions/store` † | decisions (Jev) | inMemoryDecisionStore |
| `$lib/server/domains/addresses` | ee/substrate/infra | addressesShowing |
| `$lib/server/domains/targets` | ee/substrate/infra | HostTargetError, Shows, describeShows, planTarget, readStatus, removeTarget, sameShows, setTarget, showsOf |
| `$lib/server/ee/client` | ee/substrate/infra | AppContract, Catalog, EeClient, EeDeploy, EeDeployStage, EeEvent, EeStatus, EeTransport, RepoContract, SourceFile, SourceTree, SubstrateError, SubstrateUnavailableError, import() |
| `$lib/server/ee/human` | ee/substrate/infra | requireHuman |
| `$lib/server/ee/usage` | ee/substrate/infra | AppUsage, fetchAppUsage |
| `$lib/server/env/private-env` | ee/substrate/infra | env |
| `$lib/server/errors/report` | tool/errors/http | errorReport, refusalReport |
| `$lib/server/github/api` | ee/substrate/infra | GitHubApi, GitHubApiError, GitHubCredentials, LastCommit, Repo |
| `$lib/server/github/jwt` † | ee/substrate/infra | githubAppJwt |
| `$lib/server/github/plain-errors` | ee/substrate/infra | GitHubUserError, asUserError, githubErrorReport, plainGitHubApiMessage |
| `$lib/server/http/api-error` | tool/errors/http | isApiErrorBody, jsonError |
| `$lib/server/llm/batch-json` | llm gateway | extractBatchChatContent |
| `$lib/server/llm/company-provider` | llm gateway | import() |
| `$lib/server/llm/errors` | llm gateway | LlmHttpError, LlmNotConfiguredError, isLlmHttpError, isLlmNotConfiguredError |
| `$lib/server/llm/llm-client` | llm gateway | ChatMessage, import() |
| `$lib/server/memory/llm-json-content` | llm gateway | parseLlmJsonPayload |
| `$lib/server/onboarding/assisted` | ee/substrate/infra | import() |
| `$lib/server/onboarding/founding` | ee/substrate/infra | FoundingInterviewAnswers, FoundingRecordResult, import() |
| `$lib/server/ontology/llm-json` | llm gateway | extractChatContent |
| `$lib/server/overview/sources` | brain/memory | foundingCompanyName |
| `$lib/server/website/owner-run` | ee/substrate/infra | import(), ownerRun, systemModulesKernel |
| `$lib/shell/area-nav` | ui kit | WEBSITE_TABS, currentAreaTab |
| `$lib/shell/module-copy` | ui kit | ownerModuleBlurb |
| `$lib/shell/title` | ui kit | docTitle |
