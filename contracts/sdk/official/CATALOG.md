# Official-module SDK: what already exists

Read this before adding to the SDK. **Extend an entry that fits; add a new file only for a concern no row covers**, and add its row here in the same change. Parallel waves that each invented their own page-refusal and LLM-error helpers cost a merge every time (plan/progress.md, 2026-12-11).

Import only `eigen-sdk/official` (the barrel), `eigen-sdk/official/ui` (Svelte kit, browser-safe), `eigen-sdk/official/test-kernel` (specs), `eigen-sdk/official/hostname` (needs `tldts`), `eigen-sdk/official/brand-theme` (needs `culori`), `eigen-sdk/official/browser` (node only) or `eigen-sdk/official/hub-kit` (hub modules only, needs `js-yaml`). Never a relative path into `contracts/`.

| Concern | File | Use |
|---|---|---|
| Module definition, manifest, context | `module.ts` | `defineOfficialModule`, `OfficialModuleManifest(Full)`, `OfficialModuleContext` |
| Tools, principals, refusals | `tools.ts`, `principals.ts` | `ToolDescriptor`, `toolError`, `toolRefusal`, `humanDecisionRequired`, `toolErrorCode/Details`, `actsAsMember`, `isDirectHuman`, `isViaBrain`, `principalRef` |
| Events (kernel catalog) | `events.ts`, `audit.ts` | `ctx.events`; with the person who caused it: `auditOf(ctx).emit`; the tool audit trail: `auditTrailOf(ctx).toolEvents` |
| Own data | `data.ts`, `lifecycle.ts` | `ctx.data.db()` (own schema); `companyTables()` is legacy; `lifecycle.memberRemoved` |
| People, members, groups | `people.ts`, `directory.ts`, `auth.ts` | `ctx.people` (asPerson), `directoryOf(ctx)` (names, former members, groups, `members()` with addresses), `authOf(ctx)` (roles, guest access, add member), `apiKeysOf(ctx)` (mail-only API keys) |
| Company facts | `company.ts`, `install.ts` | `companyOf(ctx)` (owner, output language); `companyLogoOf(ctx).current()` (the logo's bytes); `companySiteOf(ctx)` (website founding, onboarding skip, active visual tokens); `installOf(ctx)` (app version, hub URL, key dir, purpose-bound sealer, company name, AI readiness) |
| Keys and secrets | `keys.ts`, `oauth.ts` | `keysOf(ctx).legacyKey` / `installOf(ctx).sealer` (only purposes listed in `LEGACY_KEY_PURPOSES`); `secretsOf(ctx)` for new secrets |
| OAuth | `oauth.ts`, `oauth-relay.ts` | `oauthOf(ctx).client(...)`; `oauthKeptOf(ctx)` for a module that keeps its pre-host callback URLs (`callbackPath`, `onConnected`, `importGrant`, `callbackLocation`); relay protocol for connect-hub only |
| LLM, speech | `llm.ts`, `llm-json.ts` | `ctx.llm.chat`, `JsonChatInput`, `AttachmentChatInput` (files with a message, session pin), `isLlmNotConfigured`, `llmHttpStatus`, `isLlmTimeout`; JSON parse helpers; `speechOf(ctx)` (voice upload, format, limits, `transcribe`); test doubles in `test-kernel.ts` |
| Decisions (Jev) | `decisions.ts` | `decisionsOf(ctx).decide` with a `DecisionKindSpec`; `pick` / `pickMany` (about a person, Jev's distribution and confidence, batches: one state, many questions) with a `DecisionKindSpecFull` (`task`, `batch`); with the module's own current judge: `judgedDecisionsOf(ctx)` |
| Language | `i18n.ts`, `output-language.ts`, `time.ts` | `defineMessages` / `messageFns` (module catalog); output-language rule; `timeOf(ctx).zoneOf` |
| Mail | `mail.ts`, `mail-domains.ts` | `mailOf(ctx).mailWith` (mail a person may read); port `email.personal-mail` types (`PersonalMail` …); port `email.mail-domains` types |
| Push | `push.ts` | `ctx.push` |
| Background jobs | `jobs.ts`, `hub.ts` | `jobsOf(ctx)`: per-person queue (`enqueue`, `provideHandler`; only the job types the core lists in `MODULE_JOB_TYPES`); ticks: `hubServices(ctx).background.provideTick` |
| Hosting, domains | `hosting.ts`, `hostname.ts` | `hostingOf(ctx)` (ee, targets, certificates), `registrarOf(ctx)`; `serverOf(ctx)` (ee's app/source/secret calls as `ModuleEe`, the target rule over a module's own ee, app usage, DB pools, `eeFailureOf`) |
| GitHub | `github.ts` | `ctx.github` token client, tarballs; the company's GitHub App: `githubAppOf(ctx)` (REST client, `apiFailureOf`, app JWT) |
| Drive ports, upload limits | `drive-source.ts` | `drive.source-writer` and `drive.side-files` port types; `resolveMaxUploadBytes`, `resolveMaxFileBytes`, `formatBytes` (core re-exports them) |
| Ports between modules | `ports.ts`, `published/` | `ctx.ports.get(name)`; a provider publishes its port types in `modules/<id>/published/` (byte copy in `published/<id>/`). Co-workers: `coworkers.presence` port types, @handle (`mentionHandleOf`, `coworkerEmail`…); Calls: `callLineLabel`, `CALL_BUTTON_EMBED` (`calls.call-button`) |
| Brand theme format | `brand-theme.ts` (entry `eigen-sdk/official/brand-theme`, needs `culori`) | font classes and stacks, WCAG contrast, visual-set CSS (the core re-exports it from `$lib/brand-theme/*`); `brandFontsOf(ctx)` (the box's font copies, inlined) |
| Headless browser | `browser.ts` (entry `eigen-sdk/official/browser`, node only) | `requireBrowserExecutable`, `BrowserProbe`, `BrowserUnavailableError` (the core re-exports it from `$lib/server/browser/*`) |
| File formats | `file-signature.ts` | `detectSignatureMime` (magic bytes; the core re-exports it from `$lib/files/signature`) |
| Pages and endpoints | `pages.ts`, `routes.ts` | `pageHost()` (member, run, errorReport); `pageActions()` (`runAsClick`, `refusalReport`); `pageRefusal`; `shownErrorOf`; handler types; CSRF rule (`isForbiddenCrossSiteForm`, `isCsrfExempt`; core re-exports); `httpOf(ctx).readBodyWithIdleDeadline` / `isStalled` / `stalledResponse`; `embedsOf(ctx).load(event, '<id>.<name>')` |
| Dashboard and shell | `dashboard.ts`, `shell.ts` | published dashboard sections; `published/shell.ts` (routes, icon, blurb, events) |
| Company brain | `brain.ts` | `brainOf(ctx)`: report items, live versions, provide the backfill (`BrainItemReport`) |
| Product signals, hubs | `box-traces.ts`, `trace-wire.ts`, `contribute-wire.ts`, `hub.ts`, `module-hub*.ts` | traces / contribute / hub modules only |
| Background ticks | `hub.ts` | `backgroundOf(ctx).provideTick(tick)` for any module (the same `ModuleBackground` hubs use); returns the undo for `stop()` |
| Presence | `presence.ts`, `ui/index.ts` | `PresenceTracker` (the one implementation; core re-exports it), `presenceOf(ctx)` (tracker, share-where store, `parseWhere`); browser: `getSelfPresence`, `getCompanyPresence`, `getPresenceFocus` (client bridges `presence.*`), `PresenceStack`; double `companyWith`/`onItem` in `ui/test-doubles.ts` |
| Chat images | `chat-image.ts` | `MAX_CHAT_IMAGE_UPLOAD_BYTES`, `isCompressibleChatImage`, `chatImageTooLargeMessage` (core re-exports); `chatImagesOf(ctx).compress` |
| Brain intake | `brain-intake.ts` | item types, `planReconcile`/`canonicalAudience` (core re-exports); `brainIntakeOf(ctx)` (`provideBackfill`, `reconcile`, `parseReport`); `memoryBrainIntake()` in test-kernel |
| Access contract | `access.ts` | `accessOf(ctx)` (canAccess(Many), list/set/initializeGrants, grantsOn, registerResourceResolver, errorCode); `memoryAccess()` double in test-kernel |
| Team questions | `questions.ts` | no service: run Memory's `questions.*` tools; `teamQuestionErrorCode(err)`; `TestTeamQuestionError` in test-kernel |
| Agent runtime | `agent-runtime.ts` | `agentRuntimeOf(ctx)`: the core's runtime (`loadAgents`, `dispatchAsAgent` of a self-acting `ModuleAgentConfig`), `modulesReady`, `onShutdown`, `aiSource`, cost traces (`inTrace`, `traceCostUsd`), ledger `spentUsdToday`, `memberCapRefusal`, `asUser` (a person's DB session). Co-workers only so far |
| UI kit | `ui/index.ts` | swipe/Swipe and goto (calendar); ErrorNotice, Button, PageFrame, PageHeader, SectionHeader, StatusPill, CopyButton, Input, Label, Textarea, Checkbox, InfoPopover, Popover, SortableHead + sort, VoiceDictation, domain panels, Dialog (+ dialogSurfaceClass), CompanyHeader + BRAND_TABS / currentAreaTab / openableTabs / appHref, `cn`, UserAvatar, PublicFrame, `syncAppBadge`/`totalUnread`, NotificationsBanner, EventFormSections, GuestPicker, AiMark, presence (above); voice: `createVoiceMessageSession`, `formatVoiceTimer`, `micLevelFromSamples`, `clipHasSpeechLevelSound`/`decodeClip`, `openMicrophone`/`STALE_MICROPHONE_NOTE`, DictationField, `dictateInto`; `enhance`, `deserialize`, `invalidate(All)`, `replaceState`, `resolve`, `page`, `docTitle`, `uiLocale`, `enterSends` |
| Tests | `test-kernel.ts` | `officialTestContext`, `testToolContext`, `TestToolRegistry` + `TestActivations` (the kernel registry's gates for tool specs), `TestLlmTimeoutError`, `bindTestHost`, `bindTestPageHost`, `bindTestPageActions`, LLM error doubles, `testBrainPrincipal` |

Known overlap to consolidate later (don't add a third): `companyOf(ctx).ownerId` vs `installOf(ctx).company.ownerId`; `directoryOf(ctx)` names vs `installOf(ctx).people.displayNames`.
