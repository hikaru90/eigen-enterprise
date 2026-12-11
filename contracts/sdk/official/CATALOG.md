# Official-module SDK: what already exists

Read this before adding to the SDK. **Extend an entry that fits; add a new file only for a concern no row covers**, and add its row here in the same change. Parallel waves that each invented their own page-refusal and LLM-error helpers cost a merge every time (plan/progress.md, 2026-12-11).

Import only `eigen-sdk/official` (the barrel), `eigen-sdk/official/ui` (Svelte kit, browser-safe), `eigen-sdk/official/test-kernel` (specs), `eigen-sdk/official/hostname` (needs `tldts`) or `eigen-sdk/official/hub-kit` (hub modules only, needs `js-yaml`). Never a relative path into `contracts/`.

| Concern | File | Use |
|---|---|---|
| Module definition, manifest, context | `module.ts` | `defineOfficialModule`, `OfficialModuleManifest(Full)`, `OfficialModuleContext` |
| Tools, principals, refusals | `tools.ts`, `principals.ts` | `ToolDescriptor`, `toolError`, `toolRefusal`, `toolErrorCode/Details`, `actsAsMember` |
| Events (kernel catalog) | `events.ts`, `audit.ts` | `ctx.events`; with the person who caused it: `auditOf(ctx).emit` |
| Own data | `data.ts`, `lifecycle.ts` | `ctx.data.db()` (own schema); `companyTables()` is legacy; `lifecycle.memberRemoved` |
| People, members, groups | `people.ts`, `directory.ts`, `auth.ts` | `ctx.people` (asPerson), `directoryOf(ctx)` (names, former members, groups, `members()` with addresses), `authOf(ctx)` (roles, guest access, add member) |
| Company facts | `company.ts`, `install.ts` | `companyOf(ctx)` (owner, output language); `installOf(ctx)` (app version, hub URL, key dir, purpose-bound sealer, company name, AI readiness) |
| Keys and secrets | `keys.ts`, `oauth.ts` | `keysOf(ctx).legacyKey` / `installOf(ctx).sealer` (only purposes listed in `LEGACY_KEY_PURPOSES`); `secretsOf(ctx)` for new secrets |
| OAuth | `oauth.ts`, `oauth-relay.ts` | `oauthOf(ctx).client(...)`; `oauthKeptOf(ctx)` for a module that keeps its pre-host callback URLs (`callbackPath`, `onConnected`, `importGrant`, `callbackLocation`); relay protocol for connect-hub only |
| LLM | `llm.ts`, `llm-json.ts` | `ctx.llm.chat`, `JsonChatInput`, `isLlmNotConfigured`, `llmHttpStatus`; JSON parse helpers; test doubles in `test-kernel.ts` |
| Decisions (Jev) | `decisions.ts` | `decisionsOf(ctx).decide` with a `DecisionKindSpec`; `pick` / `pickMany` (about a person, Jev's distribution, batches) with a `DecisionKindSpecFull` (`task`, `batch`) |
| Language | `i18n.ts`, `output-language.ts`, `time.ts` | `defineMessages` / `messageFns` (module catalog); output-language rule; `timeOf(ctx).zoneOf` |
| Mail | `mail.ts`, `mail-domains.ts` | `mailOf(ctx).mailWith` (mail a person may read); port `email.personal-mail` types (`PersonalMail` …); port `email.mail-domains` types |
| Push | `push.ts` | `ctx.push` |
| Background jobs | `jobs.ts`, `hub.ts` | `jobsOf(ctx)`: per-person queue (`enqueue`, `provideHandler`; only the job types the core lists in `MODULE_JOB_TYPES`); ticks: `hubServices(ctx).background.provideTick` |
| Hosting, domains | `hosting.ts`, `hostname.ts` | `hostingOf(ctx)` (ee, targets, certificates), `registrarOf(ctx)` |
| GitHub | `github.ts` | `ctx.github` token client, tarballs |
| Drive ports | `drive-source.ts` | `drive.source-writer` port types |
| Ports between modules | `ports.ts`, `published/` | `ctx.ports.get(name)`; a provider publishes its port types in `modules/<id>/published/` (byte copy in `published/<id>/`) |
| Pages and endpoints | `pages.ts`, `routes.ts` | `pageHost()` (member, run, errorReport); `pageActions()` (`runAsClick`, `refusalReport`); `pageRefusal`; `shownErrorOf`; handler types |
| Dashboard and shell | `dashboard.ts`, `shell.ts` | published dashboard sections; `published/shell.ts` (routes, icon, blurb, events) |
| Product signals, hubs | `box-traces.ts`, `trace-wire.ts`, `contribute-wire.ts`, `hub.ts`, `module-hub*.ts` | traces / contribute / hub modules only |
| UI kit | `ui/index.ts` | ErrorNotice, Button, PageFrame, PageHeader, SectionHeader, StatusPill, CopyButton, Input, Label, Textarea, InfoPopover, Popover, Dialog, EventFormSections, SortableHead + sort, VoiceDictation, domain panels; `enhance`, `deserialize`, `invalidate(All)`, `goto`, `resolve`, `page`, `docTitle`, `uiLocale` (also `ui/locale` without Svelte), `enterSends`, `swipe` |
| Tests | `test-kernel.ts` | `officialTestContext`, `testToolContext`, `bindTestHost`, `bindTestPageHost`, `bindTestPageActions`, LLM error doubles, `testBrainPrincipal` |

Known overlap to consolidate later (don't add a third): `companyOf(ctx).ownerId` vs `installOf(ctx).company.ownerId`; `directoryOf(ctx)` names vs `installOf(ctx).people.displayNames`.
