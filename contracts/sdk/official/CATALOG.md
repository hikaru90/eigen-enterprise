# Official-module SDK: what already exists

Read this before adding to the SDK. **Extend an entry that fits; add a new file only for a concern no row covers**, and add its row here in the same change. Parallel waves that each invented their own page-refusal and LLM-error helpers cost a merge every time (plan/progress.md, 2026-12-11).

Import only `eigen-sdk/official` (the barrel), `eigen-sdk/official/ui` (Svelte kit, browser-safe), `eigen-sdk/official/test-kernel` (specs), `eigen-sdk/official/hostname` (needs `tldts`), `eigen-sdk/official/brand-theme` (needs `culori`), `eigen-sdk/official/browser` (node only) or `eigen-sdk/official/hub-kit` (hub modules only, needs `js-yaml`). Never a relative path into `contracts/`.

| Concern | File | Use |
|---|---|---|
| Module definition, manifest, context | `module.ts` | `defineOfficialModule`, `OfficialModuleManifest(Full)`, `OfficialModuleContext` |
| Tools, principals, refusals | `tools.ts`, `principals.ts` | `ToolDescriptor`, `toolError`, `toolRefusal`, `humanDecisionRequired`, `toolErrorCode/Details`, `actsAsMember`, `isDirectHuman` |
| Events (kernel catalog) | `events.ts`, `audit.ts` | `ctx.events`; with the person who caused it: `auditOf(ctx).emit` |
| Own data | `data.ts`, `lifecycle.ts` | `ctx.data.db()` (own schema); `companyTables()` is legacy; `lifecycle.memberRemoved` |
| People, members, groups | `people.ts`, `directory.ts`, `auth.ts` | `ctx.people` (asPerson), `directoryOf(ctx)` (names, former members, groups), `authOf(ctx)` (roles, guest access, add member) |
| Company facts | `company.ts`, `install.ts` | `companyOf(ctx)` (owner, output language); `companyLogoOf(ctx).current()` (the logo's bytes); `installOf(ctx)` (app version, hub URL, key dir, purpose-bound sealer, company name, AI readiness) |
| Keys and secrets | `keys.ts`, `oauth.ts` | `keysOf(ctx).legacyKey` / `installOf(ctx).sealer` (only purposes listed in `LEGACY_KEY_PURPOSES`); `secretsOf(ctx)` for new secrets |
| OAuth | `oauth.ts`, `oauth-relay.ts` | `oauthOf(ctx).client(...)`; relay protocol for connect-hub only |
| LLM | `llm.ts`, `llm-json.ts` | `ctx.llm.chat`, `JsonChatInput`, `AttachmentChatInput` (files with a message, session pin), `isLlmNotConfigured`, `llmHttpStatus`, `isLlmTimeout`; JSON parse helpers; test doubles in `test-kernel.ts` |
| Decisions (Jev) | `decisions.ts` | `decisionsOf(ctx).decide` with a `DecisionKindSpec`; `batchDecisionsOf(ctx).decideMany` with a `BatchDecisionKindSpec` (one state, many questions, Jev's confidence) |
| Language | `i18n.ts`, `output-language.ts`, `time.ts` | `defineMessages` / `messageFns` (module catalog); output-language rule; `timeOf(ctx).zoneOf` |
| Mail | `mail.ts`, `mail-domains.ts` | `mailOf(ctx).mailWith` (mail a person may read); port `email.mail-domains` types |
| Push | `push.ts` | `ctx.push` |
| Hosting, domains | `hosting.ts`, `hostname.ts` | `hostingOf(ctx)` (ee, targets, certificates), `registrarOf(ctx)` |
| GitHub | `github.ts` | `ctx.github` token client, tarballs |
| Drive ports | `drive-source.ts` | `drive.source-writer` and `drive.side-files` port types |
| Ports between modules | `ports.ts`, `published/` | `ctx.ports.get(name)`; a provider publishes its port types in `modules/<id>/published/` (byte copy in `published/<id>/`) |
| Brand theme format | `brand-theme.ts` (entry `eigen-sdk/official/brand-theme`, needs `culori`) | font classes and stacks, WCAG contrast, visual-set CSS (the core re-exports it from `$lib/brand-theme/*`); `brandFontsOf(ctx)` (the box's font copies, inlined) |
| Headless browser | `browser.ts` (entry `eigen-sdk/official/browser`, node only) | `requireBrowserExecutable`, `BrowserProbe`, `BrowserUnavailableError` (the core re-exports it from `$lib/server/browser/*`) |
| File formats | `file-signature.ts` | `detectSignatureMime` (magic bytes; the core re-exports it from `$lib/files/signature`) |
| Pages and endpoints | `pages.ts`, `routes.ts` | `pageHost()` (member, run, errorReport); `pageActions()` (`runAsClick`, `refusalReport`); `pageRefusal`; `shownErrorOf`; handler types |
| Dashboard and shell | `dashboard.ts`, `shell.ts` | published dashboard sections; `published/shell.ts` (routes, icon, blurb, events) |
| Product signals, hubs | `box-traces.ts`, `trace-wire.ts`, `contribute-wire.ts`, `hub.ts`, `module-hub*.ts` | traces / contribute / hub modules only |
| UI kit | `ui/index.ts` | ErrorNotice, Button, PageFrame, PageHeader, SectionHeader, StatusPill, CopyButton, Input, Label, Textarea, Checkbox, Dialog (+ dialogSurfaceClass), InfoPopover, Popover, SortableHead + sort, VoiceDictation, DictationField, CompanyHeader + BRAND_TABS / currentAreaTab / openableTabs / appHref, `cn`, domain panels; `enhance`, `deserialize`, `invalidate(All)`, `replaceState`, `resolve`, `page`, `docTitle`, `uiLocale`, `enterSends` |
| Tests | `test-kernel.ts` | `officialTestContext`, `testToolContext`, `TestToolRegistry` + `TestActivations` (the kernel registry's gates for tool specs), `bindTestPageActions`, `TestLlmTimeoutError`, `bindTestHost`, `bindTestPageHost`, LLM error doubles, `testBrainPrincipal` |

Known overlap to consolidate later (don't add a third): `companyOf(ctx).ownerId` vs `installOf(ctx).company.ownerId`; `directoryOf(ctx)` names vs `installOf(ctx).people.displayNames`.
