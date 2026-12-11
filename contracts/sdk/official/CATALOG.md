# Official-module SDK: what already exists

Read this before adding to the SDK. **Extend an entry that fits; add a new file only for a concern no row covers**, and add its row here in the same change. Parallel waves that each invented their own page-refusal and LLM-error helpers cost a merge every time (plan/progress.md, 2026-12-11).

Import only `eigen-sdk/official` (the barrel), `eigen-sdk/official/ui` (Svelte kit, browser-safe), `eigen-sdk/official/test-kernel` (specs), `eigen-sdk/official/hostname` (needs `tldts`) or `eigen-sdk/official/hub-kit` (hub modules only, needs `js-yaml`). Never a relative path into `contracts/`.

| Concern | File | Use |
|---|---|---|
| Module definition, manifest, context | `module.ts` | `defineOfficialModule`, `OfficialModuleManifest(Full)`, `OfficialModuleContext` |
| Tools, principals, refusals | `tools.ts`, `principals.ts` | `ToolDescriptor`, `toolError`, `toolRefusal`, `toolErrorCode/Details`, `toolErrorStatus` (the core's HTTP status of a refusal, through the host), `actsAsMember`, `isViaBrain` |
| Events (kernel catalog) | `events.ts`, `audit.ts` | `ctx.events`; with the person who caused it: `auditOf(ctx).emit` |
| Own data | `data.ts`, `lifecycle.ts` | `ctx.data.db()` (own schema; pgvector's type/operator are in the company schema: qualify them, `public.vector`, `OPERATOR(public.<=>)`); `companyTables()` is legacy; `lifecycle.memberRemoved` |
| People, members, groups | `people.ts`, `directory.ts`, `auth.ts` | `ctx.people` (asPerson), `directoryOf(ctx)` (names, former members, groups, `people()`: members with email, picture route, kind), `authOf(ctx)` (roles, guest access, add member) |
| Company facts | `company.ts`, `install.ts` | `companyOf(ctx)` (owner, output language); `installOf(ctx)` (app version, hub URL, key dir, purpose-bound sealer, company name, AI readiness) |
| Keys and secrets | `keys.ts`, `oauth.ts` | `keysOf(ctx).legacyKey` / `installOf(ctx).sealer` (only purposes listed in `LEGACY_KEY_PURPOSES`); `secretsOf(ctx)` for new secrets |
| OAuth | `oauth.ts`, `oauth-relay.ts` | `oauthOf(ctx).client(...)`; relay protocol for connect-hub only |
| LLM, speech | `llm.ts`, `llm-json.ts` | `ctx.llm.chat`, `JsonChatInput`, `isLlmNotConfigured`, `llmHttpStatus`; JSON parse helpers; `speechOf(ctx)` (voice upload, format, limits, `transcribe`); `embeddingsOf(ctx).embed(userId, inputs, task)`; test doubles in `test-kernel.ts` |
| Decisions (Jev) | `decisions.ts` | `decisionsOf(ctx).decide` with a `DecisionKindSpec` |
| Language | `i18n.ts`, `output-language.ts`, `time.ts` | `defineMessages` / `messageFns` (module catalog); output-language rule; `timeOf(ctx).zoneOf` |
| Mail | `mail.ts`, `mail-domains.ts` | `mailOf(ctx).mailWith` (mail a person may read); port `email.mail-domains` types |
| Push | `push.ts` | `ctx.push` (`toPerson`, `hasDevice`, `clear` a tag on every device; `badge`) |
| Hosting, domains | `hosting.ts`, `hostname.ts` | `hostingOf(ctx)` (ee, targets, certificates), `registrarOf(ctx)` |
| GitHub | `github.ts` | `ctx.github` token client, tarballs |
| Drive ports, upload limits | `drive-source.ts` | `drive.source-writer` port types; `resolveMaxUploadBytes`, `resolveMaxFileBytes`, `formatBytes` (core re-exports them) |
| Ports between modules | `ports.ts`, `published/` | `ctx.ports.get(name)`, `ctx.ports.onChange(name, cb)` (re-attach a subscription when the provider changes); a provider publishes its port types in `modules/<id>/published/` (byte copy in `published/<id>/`). Co-workers: `coworkers.presence` port types, @handle (`mentionHandleOf`, `coworkerEmail`…); Calls: `callLineLabel`, `CALL_BUTTON_EMBED` (`calls.call-button`); Messages: its port types + reply quote (`published/messages/ports`), the composer's Drive options, `ResumableStream` |
| Pages and endpoints | `pages.ts`, `routes.ts` | `pageHost()` (member, run, errorReport); `pageActions()` (`runAsClick`, `refusalReport`); `pageRefusal`; `shownErrorOf`; handler types; CSRF rule (`isForbiddenCrossSiteForm`, `isCsrfExempt`; core re-exports); `httpOf(ctx).readBodyWithIdleDeadline` / `isStalled` / `stalledResponse`; `embedsOf(ctx).load(event, '<id>.<name>')`, rendered with the kit's `ModuleEmbed` (`props` reach the embed's `data` once mounted) |
| Dashboard and shell | `dashboard.ts`, `shell.ts` | published dashboard sections; `published/shell.ts` (routes, icon, blurb, events) |
| Product signals, hubs | `box-traces.ts`, `trace-wire.ts`, `contribute-wire.ts`, `hub.ts`, `module-hub*.ts` | traces / contribute / hub modules only |
| Background ticks | `hub.ts` | `backgroundOf(ctx).provideTick(tick)` for any module (the same `ModuleBackground` hubs use); returns the undo for `stop()`; `backgroundOf(ctx).outsideRequest(run)` (work that outlives or runs apart from the request's DB scope) |
| Presence | `presence.ts`, `ui/index.ts` | `PresenceTracker` (the one implementation; core re-exports it), `presenceOf(ctx)` (tracker, share-where store, `parseWhere`, the heartbeat's `closureToasts`); pure `parseWhereReport`/`sameWhere` (core re-exports); browser: `getSelfPresence`, `getCompanyPresence`, `getPresenceFocus` (client bridges `presence.*`), `PresenceStack`, `PresenceDot`, `presenceLabel`/`applyPresence`/`presenceIn`; double `companyWith`/`onItem` in `ui/test-doubles.ts` |
| Chat images | `chat-image.ts` | `MAX_CHAT_IMAGE_UPLOAD_BYTES`, `isCompressibleChatImage`, `chatImageTooLargeMessage` (core re-exports); `chatImagesOf(ctx).compress` |
| Brain intake | `brain-intake.ts` | item types, `planReconcile`/`canonicalAudience`, the report schema + `parseBrainItemReport` (core re-exports); `brainIntakeOf(ctx)` (`provideBackfill`, `reconcile`, `parseReport`); `memoryBrainIntake()` in test-kernel |
| Access contract | `access.ts` | `accessOf(ctx)` (canAccess(Many), list/set/initializeGrants, grantsOn, registerResourceResolver, errorCode); `memoryAccess()` double in test-kernel |
| Team questions | `questions.ts` | no service: run Memory's `questions.*` tools; `teamQuestionErrorCode(err)`; `TestTeamQuestionError` in test-kernel |
| UI kit | `ui/index.ts` | ErrorNotice, Button, PageFrame, PageHeader, SectionHeader, StatusPill, CopyButton, Input, Label, Textarea, InfoPopover, Popover, SortableHead + sort, VoiceDictation, domain panels, Dialog, UserAvatar, PublicFrame, `syncAppBadge`/`totalUnread`, NotificationsBanner, EventFormSections, GuestPicker, AiMark, presence (above); voice: `createVoiceMessageSession`, `formatVoiceTimer`, `micLevelFromSamples`, `clipHasSpeechLevelSound`/`decodeClip`, `openMicrophone`/`STALE_MICROPHONE_NOTE`, DictationField, `dictateInto`; ModuleEmbed, `openCoworkerProfile(id)` (the core layout opens its co-worker panel), `formerMemberLabel`, `isSendKey`, `replaceState`; `enhance`, `deserialize`, `invalidate(All)`, `resolve`, `page`, `docTitle`, `uiLocale`, `enterSends` |
| Tests | `test-kernel.ts` | `officialTestContext`, `testToolContext`, `bindTestHost`, `bindTestPageHost`, `bindTestPageActions`, LLM error doubles, `testBrainPrincipal` |

Known overlap to consolidate later (don't add a third): `companyOf(ctx).ownerId` vs `installOf(ctx).company.ownerId`; `directoryOf(ctx)` names vs `installOf(ctx).people.displayNames`.
