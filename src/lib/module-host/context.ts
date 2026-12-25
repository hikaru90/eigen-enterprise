import type postgres from 'postgres'
import type * as Sdk from '../../../contracts/sdk/official'
import type * as BrandThemeSdk from '../../../contracts/sdk/official/brand-theme'
import type { WiredKernel } from '$lib/kernel/wiring'
import type { HostOAuth } from '$lib/server/oauth'
import { hostOAuth } from '$lib/server/oauth/live'
import {
  bindCoreOfficialHost,
  bindCorePageActions,
  bindCorePageHost,
  bindCoreReaderLocaleHost,
  officialBoxTraces,
  officialDecisions,
  officialSdkAudit,
  officialSdkAuth,
  officialSdkBrandFonts,
  officialSdkCompany,
  officialSdkCompanyLogo,
  officialSdkDirectory,
  officialSdkPlan,
  officialSdkGitHub,
  officialSdkHosting,
  officialSdkKeys,
  officialSdkMail,
  officialSdkRegistrar,
  type OfficialSdkServices,
  officialSdkTime,
  officialSdkApiKeys,
  officialSdkAuditTrail,
  officialSdkCompanySite,
  officialSdkGitHubApp,
  officialSdkJudgedDecide,
  officialSdkServer,
  // wave 5 groundwork (messages/calls on the SDK)
  officialSdkAccess,
  officialSdkBrainIntake,
  officialSdkChatImages,
  officialSdkEmbeds,
  officialSdkHttp,
  officialSdkPresence,
  officialSdkSpeech,
  officialSdkJobs,
  officialSdkOAuthKept,
  // co-workers on the SDK
  officialSdkAgentRuntime,
  // messages on the SDK
  officialSdkEmbeddings,
  // calls on the SDK
  officialSdkBrainAnswers,
  officialSdkNotificationSettings,
  officialSdkBlobs,
  officialSdkDocuments,
  // drive step 4
  officialSdkAccessResources,
  officialSdkDecisionLabels,
  officialSdkPreviews,
  officialSdkVision,
  officialSdkMemoryDocuments,
  officialSdkAccountNames,
  officialSdkCompanyHandle,
  // CRM groundwork
  officialSdkInteractions,
  officialSdkBrainEntities,
  // privacy mode
  officialSdkPrivacy,
  // calls on the SDK (coreApi 1.7.0)
  officialSdkNotifications,
  // CRM C5 (coreApi 1.10.0)
  officialSdkEmailAudience,
  // support channels (coreApi 1.11.0)
  officialSdkAiReadiness,
  officialSdkArchive,
  officialSdkBooks,
  officialSdkLive,
} from './official-sdk'
import { bindPortActivations, portAccess, type PortAccess } from './ports'
import { hostModuleSecrets, type ModuleSecrets } from './secrets'

/**
 * The kernel an official module is loaded into (as core module wiring sees it): what the loader
 * and the from-source registration are given.
 */
export type OfficialToolContext = Pick<
  WiredKernel,
  'registry' | 'modules' | 'activations' | 'eventSink' | 'approvals'
>

/**
 * What `tools(ctx)`, `ports(ctx)` and `start(ctx)` of an official module receive
 * (plan/phase-module-releases.md §11; contract `OfficialModuleContext`): the kernel plus `ports`,
 * whose `get` resolves at call time, `oauth`, the host OAuth service
 * (plan/phase-seo-modules.md S5): `ctx.oauth.client(moduleId, { providers: { google: { scopes } } })`
 * declares what the module needs and returns its client (sign-in, access tokens, disconnect),
 * `secrets`: `await ctx.secrets.sealer(moduleId)` seals a secret the module was given (an API key)
 * for its own table and opens it again (secrets.ts; never stored in plaintext), plus
 * `db()`: the module's own connection, its login role on its own schema mod_<id>
 * (plan/phase-module-tables.md). Call it where the query runs; it throws in a process that runs
 * modules from source without a database (the CLI, specs).
 * Plus the SDK services (contracts/sdk/official, plan/phase-module-repos.md R3): `moduleId`,
 * `events`, `data`, `people`, `llm`, `push` (official-sdk.ts) — what an SDK-only module uses.
 */
export type OfficialModuleContext = OfficialToolContext &
  OfficialSdkServices & {
    ports: PortAccess
    oauth: Pick<HostOAuth, 'client'>
    secrets: ModuleSecrets
    /** People and sign-in from core auth (contracts/sdk/official/auth.ts; official-sdk.ts officialSdkAuth). */
    auth: Sdk.ModuleAuth
    /** The company's server: ee and the hostname-target rule (contracts/sdk/official/hosting.ts). */
    hosting: Sdk.ModuleHosting
    /** Domains bought through eigenEnterprise (the control plane's domains service). */
    registrar: Sdk.ModuleRegistrar
    /** GitHub's token client, tarball reader and sweeper (contracts/sdk/official/github.ts). */
    github: Sdk.ModuleGitHub
    /** Keys a module sealed with before the SDK, for the purposes the core lists (contracts/sdk/official/keys.ts). */
    keys: Sdk.HostKeys
    /** The company's owner and a person's output language (contracts/sdk/official/company.ts). */
    company: Sdk.ModuleCompany
    /** Member names and groups (contracts/sdk/official/directory.ts; official-sdk.ts officialSdkDirectory). */
    directory: Sdk.ModuleDirectory
    /** Events with the principal who caused them (contracts/sdk/official/audit.ts). */
    audit: Sdk.ModuleAuditService
    /** Mail a person may read, by Email's rules (contracts/sdk/official/mail.ts). */
    mail: Sdk.ModuleMail
    /** A person's zone, else the company's anchor zone (contracts/sdk/official/time.ts). */
    time: Sdk.ModuleTime
    /** The company's own trace rows (contracts/sdk/official/box-traces.ts; official-sdk.ts officialBoxTraces). */
    traces: Sdk.BoxTraceServices
    /** A module's Clef decisions (contracts/sdk/official/decisions.ts; official-sdk.ts officialDecisions). */
    decisions: Sdk.ModuleDecisions
    // ── wave 5 groundwork (messages/calls on the SDK) ──
    /** Presence: the process's tracker, "Share where I am", the where parser (contracts/sdk/official/presence.ts). */
    presence: Sdk.ModulePresence
    /** The core's chat-image compression (contracts/sdk/official/chat-image.ts). */
    chatImages: Sdk.ModuleChatImages
    /** The company brain's intake: backfill, reconcile, report parser (contracts/sdk/official/brain-intake.ts). */
    brainIntake: Sdk.HostBrainIntake
    /** The access contract (contracts/sdk/official/access.ts). */
    access: Sdk.ModuleAccess
    /** Request bodies with the idle deadline (contracts/sdk/official/routes.ts). */
    http: Sdk.ModuleHttp
    /** Another module's embed for a page's load (contracts/sdk/official/routes.ts). */
    embeds: Sdk.ModuleEmbeds
    /** Speech to text through the gateway (contracts/sdk/official/llm.ts). */
    speech: Sdk.ModuleSpeech
    // ── messages on the SDK ──
    /** Text embeddings through the gateway (contracts/sdk/official/llm.ts). */
    embeddings: Sdk.ModuleEmbeddings
    // ── calls on the SDK ──
    /** A person's notification switches (contracts/sdk/official/push.ts). */
    notificationSettings: Sdk.ModuleNotificationSettings
    /** A person's own Memory answer (contracts/sdk/official/brain-intake.ts). */
    brainAnswers: Sdk.ModuleBrainAnswers
    /** The per-person job queue, for the module's own job types (contracts/sdk/official/jobs.ts). */
    jobs: Sdk.HostJobs
    /** The host OAuth service with kept callback URLs, onConnected and imports (contracts/sdk/official/oauth.ts). */
    oauthKept: Sdk.ModuleOAuthKept
    // ── co-workers on the SDK ──
    /** The core's agent runtime and the turn-side services (contracts/sdk/official/agent-runtime.ts). */
    agentRuntime: Sdk.ModuleAgentRuntimeService
    // ── brand on the SDK ──
    /** The company logo's bytes (contracts/sdk/official/company.ts; official-sdk.ts officialSdkCompanyLogo). */
    companyLogo: Sdk.ModuleCompanyLogo
    /** The box's own copies of a style's fonts (contracts/sdk/official/brand-theme.ts). */
    brandFonts: BrandThemeSdk.ModuleBrandFonts
    // ── drive step 2 ──
    /** The company's blob store, storage admin and view tokens (contracts/sdk/official/blobs.ts). */
    blobs: Sdk.ModuleBlobs
    /** The core's document readers: office text, PDF page images (contracts/sdk/official/documents.ts). */
    documents: Sdk.ModuleDocuments
    // ── drive step 4 ──
    /** Labels on logged decisions (contracts/sdk/official/decisions.ts). */
    decisionLabels: Sdk.ModuleDecisionLabels
    /** Looking at images and PDFs through a vision model (contracts/sdk/official/llm.ts). */
    vision: Sdk.ModuleVision
    /** ee's app previews (contracts/sdk/official/hosting.ts). */
    previews: Sdk.ModulePreviews
    /** The access contract's listings and the system writer's grants (contracts/sdk/official/access.ts). */
    accessResources: Sdk.ModuleAccessResources
    /** Memory's documents that are Drive files (contracts/sdk/official/documents.ts). */
    memoryDocuments: Sdk.ModuleMemoryDocuments
    /** An account's name, members and live co-workers (contracts/sdk/official/directory.ts). */
    accountNames: Sdk.ModuleAccountNames
    /** Privacy mode for one viewer: who is hidden, emails withheld (contracts/sdk/official/directory.ts). */
    privacy: Sdk.ModulePrivacy
    /** LEGACY: the request's company handle, for tables still in the company schema (contracts/sdk/official/data.ts). */
    companyHandle: Sdk.ModuleCompanyHandle
    db: () => postgres.Sql
    // Appended (website on the SDK):
    /** ee's app/source/secret calls, the target rule over a module's ee, usage, pools (contracts/sdk/official/hosting.ts). */
    server: Sdk.ModuleServer
    /** The website founding interview, the onboarding skip, the active visual tokens (contracts/sdk/official/company.ts). */
    companySite: Sdk.ModuleCompanySite
    /** Mail-only API keys (contracts/sdk/official/auth.ts). */
    apiKeys: Sdk.ModuleApiKeys
    /** The newest tool audit rows (contracts/sdk/official/audit.ts). */
    auditTrail: Sdk.ModuleAuditTrail
    // ── CRM groundwork ──
    /** The interaction ledger: report, withdraw, backfill, reads (contracts/sdk/official/interactions.ts). */
    interactions: Sdk.HostInteractions
    // CRM groundwork:
    /** Company-brain entities by web domain or email address (contracts/sdk/official/brain-intake.ts). */
    brainEntities: Sdk.HostBrainEntities
    // Appended (CRM groundwork):
    /** What the company's hosting plan includes (contracts/sdk/official/company.ts; official-sdk.ts officialSdkPlan). */
    plan: Sdk.ModulePlan
    // Appended (CRM C5, coreApi 1.10.0):
    /** Email's contact lists and their people, read-only (contracts/sdk/official/email-audience.ts). */
    emailAudience: Sdk.ModuleEmailAudience
    // Appended (support channels, coreApi 1.11.0):
    /** Whether the company's AI slots resolve, without a model call (contracts/sdk/official/ai-readiness.ts). */
    aiReadiness: Sdk.ModuleAiReadiness
    // Appended (calls on the SDK, coreApi 1.7.0):
    /** Bell notices from a module (contracts/sdk/official/notifications.ts; official-sdk.ts officialSdkNotifications). */
    notifications: Sdk.HostNotifications
    // Appended (GoBD archive, coreApi 1.15.0):
    /** The archive: put, get, find, link; no delete or update (contracts/sdk/official/archive.ts; official-sdk.ts officialSdkArchive). */
    archive: Sdk.HostArchive
    // Appended (business ledger, coreApi 1.21.0):
    /** The archive and the tamper-proof ledger for the module that keeps the books (contracts/sdk/official/books.ts; official-sdk.ts officialSdkBooks). */
    books: Sdk.HostBooks
    // Appended (live pages, coreApi 1.25.0):
    /** Says that what the module shows changed: its open pages read it again (contracts/sdk/official/live.ts; official-sdk.ts officialSdkLive). */
    live: Sdk.HostLive
  }

/**
 * The kernel part of a module's context; binds its activation store for ports and embeds and the
 * SDK host (tool errors). Each module adds its own `db` and SDK services (officialSdkServices).
 */
export function officialModuleContext(
  kernel: OfficialToolContext,
): Omit<OfficialModuleContext, 'db' | keyof OfficialSdkServices> {
  bindPortActivations(kernel.activations)
  bindCoreOfficialHost()
  bindCorePageHost(kernel)
  bindCorePageActions()
  bindCoreReaderLocaleHost()
  return {
    registry: kernel.registry,
    modules: kernel.modules,
    activations: kernel.activations,
    eventSink: kernel.eventSink,
    approvals: kernel.approvals,
    ports: portAccess(kernel.activations),
    oauth: { client: (moduleId, declaration) => hostOAuth().client(moduleId, declaration) },
    secrets: hostModuleSecrets,
    auth: officialSdkAuth(kernel),
    hosting: officialSdkHosting(),
    registrar: officialSdkRegistrar(),
    github: { ...officialSdkGitHub, app: officialSdkGitHubApp },
    keys: officialSdkKeys,
    company: officialSdkCompany,
    directory: officialSdkDirectory,
    audit: officialSdkAudit(kernel),
    mail: officialSdkMail,
    time: officialSdkTime,
    traces: officialBoxTraces(),
    decisions: { ...officialDecisions(), decideJudged: officialSdkJudgedDecide },
    // wave 5 groundwork (messages/calls on the SDK)
    presence: officialSdkPresence,
    chatImages: officialSdkChatImages,
    brainIntake: officialSdkBrainIntake,
    access: officialSdkAccess,
    http: officialSdkHttp,
    embeds: officialSdkEmbeds,
    speech: officialSdkSpeech,
    // messages on the SDK
    embeddings: officialSdkEmbeddings,
    // calls on the SDK
    notificationSettings: officialSdkNotificationSettings,
    brainAnswers: officialSdkBrainAnswers,
    jobs: officialSdkJobs,
    oauthKept: officialSdkOAuthKept,
    // co-workers on the SDK
    agentRuntime: officialSdkAgentRuntime,
    // brand on the SDK
    companyLogo: officialSdkCompanyLogo,
    brandFonts: officialSdkBrandFonts,
    // website on the SDK
    server: officialSdkServer(),
    companySite: officialSdkCompanySite,
    apiKeys: officialSdkApiKeys,
    auditTrail: officialSdkAuditTrail,
    // drive step 2
    blobs: officialSdkBlobs,
    documents: officialSdkDocuments,
    // drive step 4
    decisionLabels: officialSdkDecisionLabels,
    vision: officialSdkVision,
    previews: officialSdkPreviews(),
    accessResources: officialSdkAccessResources,
    memoryDocuments: officialSdkMemoryDocuments,
    accountNames: officialSdkAccountNames,
    companyHandle: officialSdkCompanyHandle,
    // CRM groundwork
    interactions: officialSdkInteractions,
    brainEntities: officialSdkBrainEntities,
    plan: officialSdkPlan,
    privacy: officialSdkPrivacy,
    // calls on the SDK (coreApi 1.7.0): bell notices
    notifications: officialSdkNotifications,
    // CRM C5 (coreApi 1.10.0): Email's audience, read-only
    emailAudience: officialSdkEmailAudience,
    // support channels (coreApi 1.11.0): whether the company's AI slots resolve
    aiReadiness: officialSdkAiReadiness,
    // GoBD archive (coreApi 1.15.0): put, get, find, link — no delete or update
    archive: officialSdkArchive(kernel),
    // business ledger (coreApi 1.21.0): the archive and the tamper-proof ledger, as the person
    books: officialSdkBooks,
    // live pages (coreApi 1.25.0): what the module shows changed
    live: officialSdkLive,
  }
}
