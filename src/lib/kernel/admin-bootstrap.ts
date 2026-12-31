import type { WiredKernel } from '../../../modules/index'
import type { AdminApprovalStore } from './admin-tools'
import type { ApprovalRequest, ApprovalStatus, ApprovalStore } from './approvals'
import type { DbHandle } from './db-stores'
import type { ToolDescriptor } from './types'
import { asc, eq } from 'drizzle-orm'
import {
  createModuleReleaseTools,
  KERNEL_MODULE_RELEASE_TOOL_NAMES,
  type ModuleReleasePort,
} from '$lib/module-host/tools'
import {
  createModuleSubscriptionTools,
  KERNEL_MODULE_SUBSCRIPTION_TOOL_NAMES,
  type ModuleSubscriptionPort,
} from '$lib/module-host/subscription-tools'
import { kernelApprovals } from '$lib/server/db/kernel.schema'
import {
  createAdminTools,
  kernelManifest,
  KERNEL_ADMIN_TOOL_NAMES,
  KERNEL_MODULE_ID,
} from './admin-tools'
import { createAiUsageTools, KERNEL_AI_USAGE_TOOL_NAMES, type AiUsagePort } from './ai-usage-tools'
import { createDecisionTools, KERNEL_DECISION_TOOL_NAMES, type DecisionsPort } from './decision-tools'
import { moduleSource } from './cloudevents'
import { KernelError } from './errors'
import { emitKernelEvent } from './events'
import { createExportTools, KERNEL_EXPORT_TOOL_NAMES, type ExportPort } from './export-tools'
import { createImportTools, KERNEL_IMPORT_TOOL_NAMES, type ImportPort } from './import-tools'
import { createModuleDataTools, KERNEL_MODULE_DATA_TOOL_NAMES, type ModuleDataPort } from './module-data-tools'
import { createAiCreditTools, KERNEL_AI_CREDIT_TOOL_NAMES, type AiCreditPort } from './ai-credit-tools'
import { createAiMonthlyLimitTools, KERNEL_AI_MONTHLY_LIMIT_TOOL_NAMES, type AiMonthlyLimitPort } from './ai-monthly-limit-tools'
import { createAiReplyBudgetTools, KERNEL_AI_REPLY_BUDGET_TOOL_NAMES, type AiReplyBudgetPort } from './ai-reply-budget-tools'
import { createOAuthAppTools, KERNEL_OAUTH_APP_TOOL_NAMES, type OAuthAppsPort } from './oauth-app-tools'
import {
  createMemberAiCapTools,
  KERNEL_MEMBER_AI_CAP_TOOL_NAMES,
  type MemberAiCapPort,
} from './member-ai-cap-tools'
import { createNotificationTools, KERNEL_NOTIFICATION_TOOL_NAMES, type NotificationsPort } from './notification-tools'
import { createWhatsNewTools, KERNEL_WHATS_NEW_TOOL_NAMES } from './whats-new-tools'
import { createCloudReportTools, KERNEL_CLOUD_REPORT_TOOL_NAMES, type CloudReportPort } from './cloud-report-tools'
import { createPrivacyModeTools, KERNEL_PRIVACY_MODE_TOOL_NAMES, type PrivacyModePort } from './privacy-mode-tools'
import { createOperationsTools, KERNEL_OPERATIONS_TOOL_NAMES, type OperationsPort } from './operations-tools'
import { createPlanTools, KERNEL_PLAN_TOOL_NAMES, type PlanPort } from './plan-tools'
import { createPatternTools, KERNEL_PATTERN_TOOL_NAMES, type PatternsPort } from './pattern-tools'
import { createSecretTools, KERNEL_SECRET_TOOL_NAMES, type SecretsPort } from './secret-tools'
import { createSkillTools, KERNEL_SKILL_TOOL_NAMES, type SkillsPort } from './skill-tools'
import { createSecurityTools, KERNEL_SECURITY_TOOL_NAMES, type SecurityPort } from './security-tools'
import { createLedgerTools, KERNEL_LEDGER_TOOL_NAMES, type LedgerPort } from './ledger-tools'
import { createArchiveTools, KERNEL_ARCHIVE_TOOL_NAMES, type ArchivePort } from './archive-tools'
import { createDateTools, KERNEL_DATE_TOOL_NAMES, type ParseDatePort } from './date-tools'
import { createSearchTools, KERNEL_SEARCH_TOOL_NAMES, type QuickSearchPort } from './search-tools'
import { createDashboardTools, KERNEL_DASHBOARD_TOOL_NAMES, type DashboardPort } from './dashboard-tools'
import { createGreetingTools, KERNEL_GREETING_TOOL_NAMES, type GreetingPort } from './greeting-tools'
import { createShellTools, KERNEL_SHELL_TOOL_NAMES, type ShellAttentionPort } from './shell-tools'
import { createSettingsTools, KERNEL_SETTINGS_TOOL_NAMES, type SettingsPort } from './settings-tools'
import {
  createToolSearchTools,
  createToolVectorIndex,
  KERNEL_TOOL_SEARCH_TOOL_NAMES,
  type ToolSearchEmbedder,
  type ToolVectorIndex,
  type ToolVectorStore,
} from './tool-search'
import { registerModuleTools } from './wiring'

/**
 * Boot composition for the kernel admin tools. Kept out of modules/index.ts
 * so the base kernel bootstrap stays free of admin wiring; consumers (the ee
 * CLI today, the web UI later) opt in by calling registerAdminTools(kernel).
 * Registration goes through the kernel's validated registerModuleTools path,
 * so the manifest ↔ tool contract holds here too.
 */

export type RegisterAdminToolsOptions = {
  /** Rich approval store to use instead of wrapping kernel.approvals (tests inject fakes). */
  approvals?: AdminApprovalStore
  /**
   * DB handle used to list approvals by status when kernel.approvals is a
   * plain ApprovalStore. Defaults to a pooled app handle (kernel tables carry
   * no RLS), matching the orchestrator's background path.
   */
  db?: DbHandle
  /** Overrides the live company-settings port (tests inject fakes; the live one imports the server lazily). */
  settings?: SettingsPort
  /** Overrides the live notification-devices port (tests inject fakes). */
  notifications?: NotificationsPort
  /** Overrides the live company-operations port (tests inject fakes). */
  operations?: OperationsPort
  /** Overrides the live official-module releases port (tests inject fakes). */
  moduleReleases?: ModuleReleasePort
  /** Overrides the live official-module event subscriptions port (tests inject fakes). */
  moduleSubscriptions?: ModuleSubscriptionPort
  /** Overrides the live daily-AI-cap-per-member port (tests inject fakes). */
  memberAiCap?: MemberAiCapPort
  /** Overrides the live privacy-mode port (tests inject fakes). */
  privacyMode?: PrivacyModePort
  aiMonthlyLimit?: AiMonthlyLimitPort
  aiReplyBudget?: AiReplyBudgetPort
  /** Overrides the live Settings → Sign-in apps port (tests inject fakes). */
  oauthApps?: OAuthAppsPort
  aiCredit?: AiCreditPort
  /** Overrides the live AI-usage read behind the company overview (tests inject fakes). */
  aiUsage?: AiUsagePort
  /** Overrides the live hosting-plan port (tests inject fakes). */
  plan?: PlanPort
  /** Overrides the live company-export port (tests inject fakes). */
  exports?: ExportPort
  /** Overrides the live company-import port (tests inject fakes). */
  imports?: ImportPort
  /** Overrides the live module-tables port (kernel.module_data_*; tests inject fakes). */
  moduleData?: ModuleDataPort
  /** Overrides the live decision-log port (tests inject fakes). */
  decisions?: DecisionsPort
  /** Overrides the live What's happening port (tests inject fakes). */
  patterns?: PatternsPort
  /** Overrides the live quick-search sources (tests inject fakes). */
  search?: QuickSearchPort
  /** Reading a date in plain language (dates.parse); specs pass a fake. */
  dates?: ParseDatePort
  /** Overrides the live dashboard port (tests inject fakes). */
  dashboard?: DashboardPort
  /** Overrides the live dashboard-greeting port (tests inject fakes). */
  greeting?: GreetingPort
  /** Overrides the live sidebar-attention port (tests inject fakes). */
  shellAttention?: ShellAttentionPort
  /** Overrides the live kept-secrets port (tests inject fakes). */
  secrets?: SecretsPort
  /** Overrides the live skills port (tests inject fakes). */
  skills?: SkillsPort
  /** Overrides the live security-checks port (tests inject fakes). */
  security?: SecurityPort
  /** Overrides the live "what eigenEnterprise Cloud sees" read (tests inject fakes). */
  cloudReport?: CloudReportPort
  /** Overrides the live business-ledger audit port (tests inject fakes). */
  ledger?: LedgerPort
  /** Overrides the live GoBD archive port (tests inject fakes). */
  archive?: ArchivePort
  /** Overrides the gateway embedding behind kernel.tool_search (tests inject fakes). */
  toolSearchEmbedder?: ToolSearchEmbedder
}

/**
 * Register the kernel module manifest + admin tools into a wired kernel.
 * The kernel module is self-seeded active: the admin surface cannot be gated
 * on the very store it administers without a bootstrap deadlock (nothing
 * could ever activate the first module). Opaque errors from duplicate
 * registration propagate loudly.
 */
export async function registerAdminTools(
  kernel: WiredKernel,
  options: RegisterAdminToolsOptions = {},
): Promise<void> {
  await kernel.activations.set(KERNEL_MODULE_ID, true)

  // Idempotent convergence for in-process re-entry (CLI runCli may be called
  // more than once against the singleton kernel): already fully registered is
  // a no-op, partial registration stays loud.
  const alreadyRegistered =
    kernel.modules.get(KERNEL_MODULE_ID) !== undefined &&
    [
      ...KERNEL_ADMIN_TOOL_NAMES,
      ...KERNEL_SETTINGS_TOOL_NAMES,
      ...KERNEL_NOTIFICATION_TOOL_NAMES,
      ...KERNEL_WHATS_NEW_TOOL_NAMES,
      ...KERNEL_CLOUD_REPORT_TOOL_NAMES,
      ...KERNEL_OPERATIONS_TOOL_NAMES,
      ...KERNEL_MODULE_RELEASE_TOOL_NAMES,
      ...KERNEL_MODULE_SUBSCRIPTION_TOOL_NAMES,
      ...KERNEL_MEMBER_AI_CAP_TOOL_NAMES,
      ...KERNEL_PRIVACY_MODE_TOOL_NAMES,
      ...KERNEL_AI_MONTHLY_LIMIT_TOOL_NAMES,
      ...KERNEL_AI_REPLY_BUDGET_TOOL_NAMES,
      ...KERNEL_OAUTH_APP_TOOL_NAMES,
      ...KERNEL_AI_CREDIT_TOOL_NAMES,
      ...KERNEL_AI_USAGE_TOOL_NAMES,
      ...KERNEL_PLAN_TOOL_NAMES,
      ...KERNEL_EXPORT_TOOL_NAMES,
      ...KERNEL_IMPORT_TOOL_NAMES,
      ...KERNEL_MODULE_DATA_TOOL_NAMES,
      ...KERNEL_DECISION_TOOL_NAMES,
      ...KERNEL_PATTERN_TOOL_NAMES,
      ...KERNEL_SEARCH_TOOL_NAMES,
      ...KERNEL_DATE_TOOL_NAMES,
      ...KERNEL_DASHBOARD_TOOL_NAMES,
      ...KERNEL_GREETING_TOOL_NAMES,
      ...KERNEL_SHELL_TOOL_NAMES,
      ...KERNEL_SECRET_TOOL_NAMES,
      ...KERNEL_SKILL_TOOL_NAMES,
      ...KERNEL_SECURITY_TOOL_NAMES,
      ...KERNEL_LEDGER_TOOL_NAMES,
      ...KERNEL_ARCHIVE_TOOL_NAMES,
      ...KERNEL_TOOL_SEARCH_TOOL_NAMES,
    ].every(
      (name) => kernel.registry.get(name) !== undefined,
    )
  if (alreadyRegistered) return

  kernel.modules.register(kernelManifest)

  const approvals = options.approvals ?? listableApprovalStore(kernel.approvals, options.db)
  const tools: ToolDescriptor[] = createAdminTools({
    modules: kernel.modules,
    activations: kernel.activations,
    approvals,
    tool: (name) => kernel.registry.get(name),
    eventSink: kernel.eventSink,
  })
  const aiUsagePort = options.aiUsage ?? liveAiUsagePort()
  tools.push(
    ...createSettingsTools({
      port: options.settings ?? liveSettingsPort(),
      approvalMode: kernel.approvalMode,
    }),
    ...createNotificationTools({ port: options.notifications ?? liveNotificationsPort() }),
    ...createWhatsNewTools(),
    ...createCloudReportTools({ port: options.cloudReport ?? liveCloudReportPort() }),
    ...createOperationsTools({ port: options.operations ?? liveOperationsPort() }),
    ...createModuleReleaseTools({ port: options.moduleReleases ?? liveModuleReleasePort() }),
    ...createModuleSubscriptionTools({ port: options.moduleSubscriptions ?? liveModuleSubscriptionPort() }),
    ...createMemberAiCapTools({ port: options.memberAiCap ?? liveMemberAiCapPort(), usage: aiUsagePort }),
    ...createPrivacyModeTools({ port: options.privacyMode ?? livePrivacyModePort(kernel) }),
    ...createAiMonthlyLimitTools({ port: options.aiMonthlyLimit ?? liveAiMonthlyLimitPort() }),
    ...createAiReplyBudgetTools({ port: options.aiReplyBudget ?? liveAiReplyBudgetPort() }),
    ...createOAuthAppTools({ port: options.oauthApps ?? liveOAuthAppsPort() }),
    ...createAiCreditTools({ port: options.aiCredit ?? liveAiCreditPort() }),
    ...createAiUsageTools({ port: aiUsagePort }),
    ...createPlanTools({ port: options.plan ?? livePlanPort() }),
    ...createExportTools({ port: options.exports ?? liveExportPort() }),
    ...createImportTools({ port: options.imports ?? liveImportPort() }),
    ...createModuleDataTools({ port: options.moduleData ?? liveModuleDataPort(kernel) }),
    ...createDecisionTools({ port: options.decisions ?? liveDecisionsPort() }),
    ...createPatternTools({ port: options.patterns ?? livePatternsPort() }),
    ...createSearchTools({ port: options.search ?? liveSearchPort() }),
    ...createDateTools({ port: options.dates ?? liveDatesPort() }),
    ...createDashboardTools({ port: options.dashboard ?? liveDashboardPort() }),
    ...createGreetingTools({ port: options.greeting ?? liveGreetingPort() }),
    ...createShellTools({ port: options.shellAttention ?? liveShellAttentionPort() }),
    ...createSecretTools({ port: options.secrets ?? liveSecretsPort() }),
    ...createSkillTools({ port: options.skills ?? liveSkillsPort() }),
    ...createSecurityTools({ port: options.security ?? liveSecurityPort() }),
    ...createLedgerTools({ port: options.ledger ?? liveLedgerPort() }),
    ...createArchiveTools({ port: options.archive ?? liveArchivePort() }),
    ...createToolSearchTools({
      tools: () => kernel.registry.list(),
      isToolActive: (name) => kernel.modules.isToolActive(name),
      index: options.toolSearchEmbedder ? createToolVectorIndex(options.toolSearchEmbedder) : liveToolVectorIndex(),
    }),
  )
  registerModuleTools(kernel.registry, kernel.modules, tools)
}

/**
 * The process's one tool vector index (kernel.tool_search): every kernel this process
 * composes shares the cache; the vectors are kept in the database (tool_vector), so a restart
 * reads them back and only new or changed tool texts are embedded.
 */
let liveIndex: ToolVectorIndex | null = null
function liveToolVectorIndex(): ToolVectorIndex {
  liveIndex ??= createToolVectorIndex(liveToolSearchEmbedder(), { store: liveToolVectorStorePort() })
  return liveIndex
}

/**
 * The gateway's embedding model, loaded on first use (task assistant.tool_search_embedding,
 * paid by the caller). Tool texts and queries are not logged (contentOrigin memory: a query
 * carries the person's words).
 */
function liveToolSearchEmbedder(): ToolSearchEmbedder {
  const llm = () => import('$lib/server/llm/llm-client')
  return {
    model: async (payerId) => (await llm()).describeEmbeddingModel(payerId),
    embed: async (payerId, texts) => {
      const [{ llmCreateEmbeddings }, { extractEmbeddings }] = await Promise.all([llm(), import('$lib/server/llm/embedding')])
      const body = await llmCreateEmbeddings({
        userId: payerId,
        input: texts,
        task: 'assistant.tool_search_embedding',
        contentOrigin: 'memory',
      })
      return extractEmbeddings(body)
    },
  }
}

/** The live tool vector store, loaded on first use (like the embedder). */
function liveToolVectorStorePort(): ToolVectorStore {
  const live = async () => (await import('$lib/server/tool-vectors/store')).liveToolVectorStore
  return {
    load: async (keys) => (await live()).load(keys),
    save: async (vectors) => (await live()).save(vectors),
  }
}

/** The live module-tables port (kernel.module_data_*), loaded on first use. */
function liveModuleDataPort(kernel: WiredKernel): ModuleDataPort {
  const live = async () =>
    (await import('$lib/server/module-db-live')).liveModuleDataPort((id) => kernel.modules.get(id) !== undefined)
  return {
    list: async () => (await live()).list(),
    remove: async (id) => (await live()).remove(id),
  }
}

/** A member's kept passwords and keys (the secret vault), loaded on first use. */
function liveSecretsPort(): SecretsPort {
  const live = () => import('$lib/server/secrets/vault')
  const store = async () => (await live()).liveVaultStore
  return {
    list: async (viewerId) => (await store()).list(viewerId),
    people: async (viewerId) => (await live()).peopleFor(viewerId),
    add: async (input) => (await live()).keepNamedSecret(input),
    reveal: async (viewerId, id) => (await live()).revealSecret(viewerId, id),
    update: async (viewerId, id, details) => (await store()).update(viewerId, id, details),
    share: async (viewerId, id, change) => (await store()).share(viewerId, id, change),
    remove: async (viewerId, id) => (await store()).remove(viewerId, id),
  }
}

/** The skills (src/lib/server/skills), loaded on first use. */
function liveSkillsPort(): SkillsPort {
  const store = async () => (await import('$lib/server/skills/store')).liveSkillStore
  return {
    list: async (viewerId) => (await store()).list(viewerId),
    get: async (viewerId, id) => (await store()).get(viewerId, id),
    versions: async (viewerId, id) => (await store()).versions(viewerId, id),
    people: async (viewerId) => (await import('$lib/server/secrets/vault')).peopleFor(viewerId),
    create: async (viewerId, row) => (await store()).create(viewerId, row),
    change: async (viewerId, id, change) => (await store()).change(viewerId, id, change),
    setAudience: async (viewerId, id, audience) => (await store()).setAudience(viewerId, id, audience),
    remove: async (viewerId, id) => (await store()).remove(viewerId, id),
    read: async (input) => (await import('$lib/server/skills/import')).readSkillFrom(input),
  }
}

/** The live settings port, loaded on first use so registering the tools touches no server module. */
function liveSettingsPort(): SettingsPort {
  const live = async () => (await import('$lib/server/settings/agent-settings')).agentSettingsPort
  return {
    modelFor: async (identity) => (await live()).modelFor(identity),
    person: async (id) => (await live()).person(id),
    read: async () => (await live()).read(),
    apply: async (change, actor) => (await live()).apply(change, actor),
    models: async (query) => (await live()).models(query),
  }
}

/** The live notification-devices port, loaded on first use (like the settings port). */
function liveNotificationsPort(): NotificationsPort {
  const live = async () => (await import('$lib/server/push/test-notification')).liveNotificationsPort
  return {
    devices: async (userId) => (await live()).devices(userId),
    sendTest: async (userId, deviceId) => (await live()).sendTest(userId, deviceId),
    loadSettings: async (userId) => (await live()).loadSettings(userId),
    saveSettings: async (userId, input) => (await live()).saveSettings(userId, input),
    // The inbox (the bell): its own service over the same sources the dashboard's Needs you reads.
    inbox: async (userId) => {
      const [{ loadInbox }, { liveInboxDeps }] = await Promise.all([inboxService(), inboxLive()])
      return loadInbox(await liveInboxDeps(), userId)
    },
    markRead: async (userId, keys) => {
      const [{ markInboxRead, InboxError }, { liveInboxDeps }] = await Promise.all([inboxService(), inboxLive()])
      try {
        return await markInboxRead(await liveInboxDeps(), userId, keys)
      } catch (e) {
        if (e instanceof InboxError) throw new KernelError('invalid_input', e.message)
        throw e
      }
    },
  }
}
const inboxService = () => import('$lib/server/notifications/inbox')
const inboxLive = () => import('$lib/server/notifications/inbox-sources')

/** The live daily-AI-cap-per-member port (DC3), loaded on first use (like the settings port). */
function liveMemberAiCapPort(): MemberAiCapPort {
  const cap = async () => await import('$lib/server/llm/member-daily-cap')
  const store = async () => (await import('$lib/server/llm/member-daily-cap-store')).memberDailyCapStore
  return {
    readCapUsd: async () => (await store()).readCapUsd(),
    setCapUsd: async (value, actor) => (await store()).setCapUsd(value, actor),
    usageToday: async (userId) => (await cap()).memberAiUsageToday(userId),
    replyCost: async (userId, messageId, billing) => (await store()).replyCost(userId, messageId, billing),
    billing: async () => (await import('$lib/server/ai-usage/billing-env')).aiBillingFromEnv(),
    eigenInferenceUsdToday: async (userId) => (await store()).eigenInferenceUsdSince(userId, (await cap()).utcDayStart(new Date())),
  }
}

/** The live privacy-mode port (company_privacy, the members store, kernel audit), loaded on first use. */
function livePrivacyModePort(kernel: WiredKernel): PrivacyModePort {
  const live = () => import('$lib/server/privacy/live')
  return {
    read: async () => (await live()).readPrivacySetting(),
    members: async () => {
      const { dbMemberStore } = await import('$lib/server/members/db-store')
      return (await dbMemberStore.listMembers()).map((m) => ({ id: m.id, name: m.name, email: m.email, kind: m.kind }))
    },
    write: async (setting, actor) => (await live()).writePrivacySetting(setting, actor),
    audit: async (event) => {
      await emitKernelEvent(kernel.eventSink, { ...event, source: moduleSource(KERNEL_MODULE_ID) })
    },
  }
}

/** The live monthly-AI-limit port, loaded on first use. */
function liveAiMonthlyLimitPort(): AiMonthlyLimitPort {
  return {
    read: async () => (await import('$lib/server/llm/company-monthly-limit')).companyMonthlyAi(),
    setLimitEur: async (value, actor) =>
      (await import('$lib/server/llm/company-monthly-limit-store')).companyMonthlyLimitStore.setLimitEur(value, actor),
  }
}

/** The live "most one answer may cost" port, loaded on first use. */
function liveAiReplyBudgetPort(): AiReplyBudgetPort {
  const store = async () => (await import('$lib/server/llm/company-reply-budget-store')).companyReplyBudgetStore
  return {
    read: async () => {
      const [{ budgetCurrency, QUESTION_MAX_STEPS }, { aiBillingFromEnv }] = await Promise.all([
        import('$lib/server/agent/question-budget'),
        import('$lib/server/ai-usage/billing-env'),
      ])
      return { amount: await (await store()).read(), currency: budgetCurrency(aiBillingFromEnv()), maxSteps: QUESTION_MAX_STEPS }
    },
    setAmount: async (value, actor) => (await store()).set(value, actor),
  }
}

/** The live Settings → Sign-in apps port (host OAuth clients), loaded on first use. */
function liveOAuthAppsPort(): OAuthAppsPort {
  const live = async () => Promise.all([import('$lib/server/oauth/apps'), (await import('$lib/server/oauth/live')).liveOAuthAppsAdmin()] as const)
  return {
    list: async () => {
      const [apps, deps] = await live()
      return apps.oauthAppEntries(deps)
    },
    set: async (input, actor) => {
      const [apps, deps] = await live()
      return apps.setOAuthApp(deps, input, actor)
    },
    clear: async (provider) => {
      const [apps, deps] = await live()
      return apps.clearOAuthApp(deps, provider)
    },
  }
}

/** The live AI credit port, loaded on first use; a company without a hosted plan has none. */
function liveAiCreditPort(): AiCreditPort {
  return {
    current: async () => ((await import('$lib/server/plan')).currentPlan() ? (await import('$lib/server/ai-credit')).aiCredit.current() : null),
  }
}

/** The live hosting plan, loaded on first use (registering the tools touches no server module). */
function livePlanPort(): PlanPort {
  const live = () => import('$lib/server/plan')
  return {
    usage: async () => (await live()).planGate.usage(),
    ownerEmail: async (userId) => {
      const { dbMemberStore } = await import('$lib/server/members/db-store')
      const m = await dbMemberStore.getMember(userId)
      return m?.role === 'owner' ? m.email : null
    },
    upgrade: async (input) => (await live()).upgradePlan(input),
  }
}

/** The live "what eigenEnterprise Cloud sees" read, loaded on first use (registering the tools touches no server module). */
function liveCloudReportPort(): CloudReportPort {
  return { read: async () => (await import('$lib/server/fleet/cloud-report')).readCloudReport() }
}

/** The live security-checks port, loaded on first use (registering the tools touches no server module). */
function liveSecurityPort(): SecurityPort {
  const live = async () => (await import('$lib/server/security/live')).liveSecurityPort
  return {
    status: async (userId) => (await live()).status(userId),
    run: async () => (await live()).run(),
    accept: async (id, by, note) => (await live()).accept(id, by, note),
    undoAccept: async (id, by) => (await live()).undoAccept(id, by),
  }
}

/** The live business-ledger audit port, loaded on first use (registering the tools touches no server module). */
function liveLedgerPort(): LedgerPort {
  const live = async () => (await import('$lib/server/ledger/live')).liveLedgerPort
  return {
    canAudit: async (userId) => (await live()).canAudit(userId),
    status: async () => (await live()).status(),
    verify: async (ledger) => (await live()).verify(ledger),
    witnessNow: async () => (await live()).witnessNow(),
  }
}

/** The live GoBD archive port, loaded on first use (registering the tools touches no server module). */
function liveArchivePort(): ArchivePort {
  const live = async () => (await import('$lib/server/archive/live')).liveArchivePort
  return {
    member: async (userId) => (await live()).member(userId),
    assertLedger: async () => (await live()).assertLedger(),
    list: async (input) => (await live()).list(input),
    get: async (id) => (await live()).get(id),
    history: async (id) => (await live()).history(id),
    readFile: async (id, renditionId) => (await live()).readFile(id, renditionId),
    counts: async () => (await live()).counts(),
    holds: async (input) => (await live()).holds(input),
    settings: async () => (await live()).settings(),
    put: async (actor, input) => (await live()).put(actor, input),
    amend: async (actor, id, input) => (await live()).amend(actor, id, input),
    void: async (actor, id, reason) => (await live()).void(actor, id, reason),
    link: async (actor, id, toRef, relation) => (await live()).link(actor, id, toRef, relation),
    addRendition: async (actor, id, input) => (await live()).addRendition(actor, id, input),
    hold: async (actor, scope, reason, note) => (await live()).hold(actor, scope, reason, note),
    release: async (actor, holdId, reason) => (await live()).release(actor, holdId, reason),
    setSettings: async (actor, input) => (await live()).setSettings(actor, input),
    verify: async () => (await live()).verify(),
  }
}

/** The live AI-usage read, loaded on first use (registering the tools touches no server module). */
function liveAiUsagePort(): AiUsagePort {
  const live = async () => (await import('$lib/server/ai-usage/store')).liveAiUsagePort
  return {
    rows: async (period) => (await live()).rows(period),
    billing: async () => (await live()).billing(),
    calls: async (filter) => (await live()).calls(filter),
  }
}

/** The live company-operations port (logo, backup now, release install and rollback), loaded on first use. */
function liveOperationsPort(): OperationsPort {
  const live = async () => (await import('$lib/server/settings/operations')).liveOperationsPort
  return {
    can: async (userId, capability) => (await live()).can(userId, capability),
    setLogo: async (userId, input) => (await live()).setLogo(userId, input),
    recropLogo: async (userId, crop) => (await live()).recropLogo(userId, crop),
    removeLogo: async (userId) => (await live()).removeLogo(userId),
    runBackup: async (author) => (await live()).runBackup(author),
    releaseStatus: async () => (await live()).releaseStatus(),
    encryptionStatus: async () => (await live()).encryptionStatus(),
    installRelease: async (release, author) => (await live()).installRelease(release, author),
    rollbackRelease: async (author, to) => (await live()).rollbackRelease(author, to),
  }
}

/** The live official-module event subscriptions port (the process's delivery, started at boot), loaded on first use. */
function liveModuleSubscriptionPort(): ModuleSubscriptionPort {
  return {
    canManage: async (userId) => {
      const [{ roleCan }, { getUserRole }] = await Promise.all([
        import('$lib/server/auth/capabilities'),
        import('$lib/server/auth/user-role'),
      ])
      return roleCan(await getUserRole(userId), 'modules.manage')
    },
    status: async () => (await import('$lib/module-host/subscriptions')).officialEventDelivery().status(),
  }
}

/** The live official-module releases port (the process's loader, started at boot), loaded on first use. */
function liveModuleReleasePort(): ModuleReleasePort {
  const host = async () => (await import('$lib/module-host/boot')).officialModuleHost()
  const ops = async () => (await import('$lib/server/settings/operations')).liveOperationsPort
  return {
    canManage: async (userId) => (await ops()).can(userId, 'updates.manage'),
    status: async () => (await host()).status(),
    install: async (id, version, by) => (await host()).install(id, version, by),
    rollback: async (id, by) => (await host()).rollback(id, by),
    available: async (id) => (await host()).available(id),
  }
}

/** The live company-export port, loaded on first use (registering the tools touches no server module). */
function liveExportPort(): ExportPort {
  const live = async () => (await import('$lib/server/export/company/live')).liveExportPort
  return {
    isOwner: async (userId) => (await live()).isOwner(userId),
    start: async (userId) => (await live()).start(userId),
    get: async (id) => (await live()).get(id),
    list: async () => (await live()).list(),
    remove: async (id) => (await live()).remove(id),
  }
}

/** The live company-import port, loaded on first use (registering the tools touches no server module). */
function liveImportPort(): ImportPort {
  const live = async () => (await import('$lib/server/import/company/live')).liveImportPort
  return {
    isAdmin: async (userId) => (await live()).isAdmin(userId),
    start: async (userId, archive) => (await live()).start(userId, archive),
    assign: async (id, assignments) => (await live()).assign(id, assignments),
    run: async (id, userId) => (await live()).run(id, userId),
    get: async (id) => (await live()).get(id),
    latest: async () => (await live()).latest(),
  }
}

/** The live decision-log port (CB2), loaded on first use (registering the tools touches no server module). */
function liveDecisionsPort(): DecisionsPort {
  const live = async () => (await import('$lib/server/decisions/live')).liveDecisionsPort
  return {
    kinds: async () => (await live()).kinds(),
    log: async (input) => (await live()).log(input),
    questions: async (userId) => (await live()).questions(userId),
    answer: async (userId, decisionId, choice) => (await live()).answer(userId, decisionId, choice),
    label: async (userId, decisionId, choice) => (await live()).label(userId, decisionId, choice),
  }
}

/** The live What's happening port, loaded on first use (like the decisions port). */
function livePatternsPort(): PatternsPort {
  const live = async () => (await import('$lib/server/patterns/port')).livePatternsPort
  return {
    view: async (roles) => (await live()).view(roles),
    refresh: async () => (await live()).refresh(),
  }
}

/** The live dashboard port, loaded on first use (like the patterns port). */
function liveDashboardPort(): DashboardPort {
  const live = async () => (await import('$lib/server/dashboard/port')).liveDashboardPort
  return {
    inbox: async (ctx) => (await live()).inbox(ctx),
    sections: async (userId) => (await live()).sections(userId),
    setSections: async (userId, prefs) => (await live()).setSections(userId, prefs),
    doneKeys: async (userId) => (await live()).doneKeys(userId),
    markDone: async (userId, key) => (await live()).markDone(userId, key),
    undoDone: async (userId, key) => (await live()).undoDone(userId, key),
  }
}

/** The live dashboard-greeting port, loaded on first use (like the dashboard port). */
function liveGreetingPort(): GreetingPort {
  const live = async () => (await import('$lib/server/dashboard/greeting-live')).liveGreetingPort
  return { greeting: async (ctx, input) => (await live()).greeting(ctx, input) }
}

/** The live sidebar-attention port, loaded on first use (like the dashboard port). */
function liveShellAttentionPort(): ShellAttentionPort {
  const live = async () => (await import('$lib/server/shell/attention-live')).liveShellAttentionPort
  return { attention: async (ctx) => (await live()).attention(ctx) }
}

/**
 * Adapt a plain ApprovalStore to the admin listing capability. Stores that
 * already implement list() pass through untouched. Otherwise pending listing
 * delegates to listPending(); any other status needs a DB handle and fails
 * loud without one — no silent empty results.
 */
export function listableApprovalStore(store: ApprovalStore, db?: DbHandle): AdminApprovalStore {
  if (typeof (store as AdminApprovalStore).list === 'function') {
    return store as AdminApprovalStore
  }

  const list = async (status?: ApprovalStatus): Promise<ApprovalRequest[]> => {
    if (status === 'pending') return store.listPending()
    if (!db) {
      if (status === undefined) {
        throw new Error(
          'cannot list approvals without a status filter: this store has no full listing and no DB handle was provided',
        )
      }
      throw new Error(
        `cannot list approvals with status "${status}": this store has no status listing and no DB handle was provided`,
      )
    }
    return listApprovalsFromDb(db, status)
  }

  return {
    create: (req) => store.create(req),
    decide: (id, status, decidedBy) => store.decide(id, status, decidedBy),
    listPending: () => store.listPending(),
    latestFor: (toolName, principalId) => store.latestFor(toolName, principalId),
    consume: (id) => store.consume(id),
    openFor: (toolName, principalId) => store.openFor(toolName, principalId),
    list,
  }
}

const approvalColumns = {
  id: kernelApprovals.id,
  toolName: kernelApprovals.toolName,
  input: kernelApprovals.input,
  principalId: kernelApprovals.principalId,
  status: kernelApprovals.status,
  decidedBy: kernelApprovals.decidedBy,
  decidedAt: kernelApprovals.decidedAt,
  consumedAt: kernelApprovals.consumedAt,
}

async function listApprovalsFromDb(
  db: DbHandle,
  status?: ApprovalStatus,
): Promise<ApprovalRequest[]> {
  const handle = typeof db === 'function' ? await db() : db
  const rows = await handle
    .select(approvalColumns)
    .from(kernelApprovals)
    .where(status === undefined ? undefined : eq(kernelApprovals.status, status))
    .orderBy(asc(kernelApprovals.createdAt))
  return rows.map((row) => ({
    id: row.id,
    toolName: row.toolName,
    input: row.input,
    principalId: row.principalId,
    status: row.status,
    ...(row.decidedBy === null ? {} : { decidedBy: row.decidedBy }),
    ...(row.decidedAt === null ? {} : { decidedAt: row.decidedAt.toISOString() }),
    ...(row.consumedAt ? { consumedAt: row.consumedAt.toISOString() } : {}),
  }))
}

/** Reading a date in plain language (dates.parse), loaded on first use. */
function liveDatesPort(): ParseDatePort {
  return {
    parse: async (ctx, input) => (await import('$lib/server/dates/parse')).parseDateWords({ userId: ctx.principal.id, ...input }),
  }
}

/** The live quick-search sources (the ⌘K spotlight), loaded on first use. */
function liveSearchPort(): QuickSearchPort {
  return { sources: async (ctx) => (await import('$lib/server/search/quick-search')).quickSearchSources(ctx) }
}
