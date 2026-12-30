import { fact } from '$lib/i18n/stored-fact'
import type { ApprovalRequest, ApprovalStatus, ApprovalStore } from './approvals'
import type { ToolDescriptor } from './types'
import { z } from 'zod'
import { approvalActionLabel } from '$lib/chat/approval-copy'
import { KERNEL_MODULE_RELEASE_TOOL_NAMES } from '$lib/module-host/tools'
import { KERNEL_MODULE_SUBSCRIPTION_TOOL_NAMES } from '$lib/module-host/subscription-tools'
import { KERNEL_AI_USAGE_TOOL_NAMES } from './ai-usage-tools'
import { KERNEL_PLAN_TOOL_NAMES } from './plan-tools'
import { KERNEL_DECISION_TOOL_NAMES } from './decision-tools'
import { KernelError } from './errors'
import { moduleSource } from './cloudevents'
import { emitKernelEvent, type EventSink } from './events'
import { KERNEL_EXPORT_TOOL_NAMES } from './export-tools'
import { KERNEL_IMPORT_TOOL_NAMES } from './import-tools'
import { KERNEL_MODULE_DATA_TOOL_NAMES } from './module-data-tools'
import { KERNEL_AI_CREDIT_TOOL_NAMES } from './ai-credit-tools'
import { KERNEL_AI_MONTHLY_LIMIT_TOOL_NAMES } from './ai-monthly-limit-tools'
import { KERNEL_AI_REPLY_BUDGET_TOOL_NAMES } from './ai-reply-budget-tools'
import { KERNEL_OAUTH_APP_TOOL_NAMES } from './oauth-app-tools'
import { KERNEL_MEMBER_AI_CAP_TOOL_NAMES } from './member-ai-cap-tools'
import { KERNEL_PRIVACY_MODE_TOOL_NAMES } from './privacy-mode-tools'
import { moduleSwitchedOff, type ActivationStore, type ModuleManifest, type ModuleRegistry } from './modules'
import { KERNEL_NOTIFICATION_TOOL_NAMES } from './notification-tools'
import { KERNEL_WHATS_NEW_TOOL_NAMES } from './whats-new-tools'
import { KERNEL_CLOUD_REPORT_TOOL_NAMES } from './cloud-report-tools'
import { KERNEL_OPERATIONS_TOOL_NAMES } from './operations-tools'
import { KERNEL_DASHBOARD_TOOL_NAMES } from './dashboard-tools'
import { KERNEL_GREETING_TOOL_NAMES } from './greeting-tools'
import { KERNEL_SHELL_TOOL_NAMES } from './shell-tools'
import { KERNEL_PATTERN_TOOL_NAMES } from './pattern-tools'
import { KERNEL_DATE_TOOL_NAMES } from './date-tools'
import { KERNEL_SEARCH_TOOL_NAMES } from './search-tools'
import { KERNEL_SECRET_TOOL_NAMES } from './secret-tools'
import { KERNEL_SKILL_TOOL_NAMES } from './skill-tools'
import { KERNEL_SECURITY_TOOL_NAMES } from './security-tools'
import { KERNEL_LEDGER_TOOL_NAMES } from './ledger-tools'
import { KERNEL_ARCHIVE_TOOL_NAMES } from './archive-tools'
import { isDirectHuman } from './principals'
import { KERNEL_SETTINGS_TOOL_NAMES } from './settings-tools'
import { KERNEL_TOOL_SEARCH_TOOL_NAMES } from './tool-search'

/**
 * Kernel admin surface: module activation and approval decisions as regular
 * kernel tools. The CLI, the web UI, and future agents all share this one
 * permissioned, audited path — there is no out-of-band admin channel.
 */

export const KERNEL_MODULE_ID = 'kernel'

/** Tool names owned by the kernel module (single source of truth for the manifest). */
export const KERNEL_ADMIN_TOOL_NAMES = [
  'kernel.module_list',
  'kernel.module_activate',
  'kernel.module_deactivate',
  'kernel.approvals_list',
  'kernel.approvals_decide',
] as const

/**
 * Approval stores that can list requests by status. The base ApprovalStore
 * surface only exposes pending requests; admin listing needs the richer
 * capability. See admin-bootstrap.listableApprovalStore for the wiring.
 */
export type AdminApprovalStore = ApprovalStore & {
  list(status?: ApprovalStatus): Promise<ApprovalRequest[]>
}

/** The kernel module manifest (admin tools are gated like any other module). */
export const kernelManifest: ModuleManifest = {
  id: KERNEL_MODULE_ID,
  name: 'Kernel',
  // The kernel's own admin surface: never an owner-facing module card or page.
  internal: true,
  version: '0.2.0',
  description:
    'Module activation, approval decisions, who the agent runs as (whoami), the company settings (read; changes always wait for a person), privacy mode (owner and admins; each switch waits for a person), the daily AI cap per member and a person’s own AI usage today, a person’s own notification devices and settings, a person’s own kept passwords and keys (as references, never a value), the skills the AI works by (a person’s own and the company’s), what changed in each release (What’s new), what eigenEnterprise Cloud sees of the company (the last report this server sent; owner and admins), the company logo, a backup now and installing a release (each waits for the owner), the company export (owner only) and importing one into a fresh install (admins; each step waits for a person), the stored tables of removed modules (list, delete; admins), and the decision plane: decision kinds with their agreement, the decision log, and a person’s open decision questions and answers.',
  // `settings`: the company settings tools (settings-tools.ts) belong to the kernel core;
  // `notifications`: a person's own notification devices (notification-tools.ts).
  // `decisions`: the decision plane's kinds, log and Needs you questions (decision-tools.ts, CB2).
  // `dashboard`: What's happening, the brain's activity digest (pattern-tools.ts), the person's inbox + section choice (dashboard-tools.ts) and the line under their greeting (greeting-tools.ts).
  // `ledger`: the business ledgers' audit reads, head and chain check, and witnessing by Cloud now (ledger-tools.ts, plan/phase-business-ledger.md A0).
  // `archive`: the GoBD archive: list, read, archive, amend, void, link, holds, settings, verify (archive-tools.ts, A1).
  // `security`: the read-only checks of this install, Settings → Security (security-tools.ts).
  // `search`: quick search, the ⌘K spotlight's results (search-tools.ts, wish b932e322).
  // `dates`: a date in plain language → the date (date-tools.ts), the date field's yellow box.
  // `shell`: the sidebar's numbers and marks, what waits for the person in each part of the app (shell-tools.ts).
  // `skills`: how certain work is done, for the assistant and the AI co-workers, Settings → Skills (skill-tools.ts).
  toolNamespaces: [KERNEL_MODULE_ID, 'settings', 'notifications', 'decisions', 'dashboard', 'search', 'dates', 'security', 'shell', 'ledger', 'archive', 'skills'],
  tools: [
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
  ],
  permissions: { roles: ['admin'] },
}

export type AdminToolDeps = {
  modules: ModuleRegistry
  activations: ActivationStore
  approvals: AdminApprovalStore
  /**
   * The registered descriptor of a tool name (the registry's get). Decides
   * whether a request belongs to an always-ask tool (approvalAlways), which
   * only a human principal may decide.
   */
  tool: (name: string) => ToolDescriptor | undefined
  /** Where `approval.decided` goes. */
  eventSink: EventSink
}

/**
 * Tells subscribers an approval was decided: ids and the decision, never the request's input. The
 * decision is stored by now and stands: a failed emit is logged and does not turn it into an error.
 */
async function announceDecision(sink: EventSink, approval: ApprovalRequest, decidedBy: string): Promise<void> {
  try {
    await emitKernelEvent(sink, {
      type: 'approval.decided',
      principalId: decidedBy,
      source: moduleSource(KERNEL_MODULE_ID),
      payload: { approvalId: approval.id, tool: approval.toolName, decision: approval.status, requestedBy: approval.principalId, decidedBy },
    })
  } catch (err) {
    console.error('[approvals] approval.decided was not emitted; the decision stands', { approvalId: approval.id, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * The core is what has no sidebar entry: the kernel and every `internal`
 * module (owner, 2026-11-12: everything with a sidebar entry is a plugin and
 * can be switched off; the core cannot).
 */
export function isCoreModule(manifest: ModuleManifest): boolean {
  return manifest.id === KERNEL_MODULE_ID || manifest.internal === true
}

/**
 * Internal modules that are off everywhere except where someone switched them on: the demo company
 * seed. It is not a company's core: an admin switches it off like a plugin (kernel.module_deactivate,
 * Settings → Modules).
 */
export const SWITCHABLE_INTERNAL_MODULE_IDS: ReadonlySet<string> = new Set(['demo'])

/** Core, and so never switched off (the switchable internal modules above are not). */
function cannotSwitchOff(manifest: ModuleManifest): boolean {
  return isCoreModule(manifest) && !SWITCHABLE_INTERNAL_MODULE_IDS.has(manifest.id)
}

const moduleListInput = z.object({})
const moduleIdInput = z.object({ module_id: z.string().min(1) })
const approvalsListInput = z.object({
  status: z.enum(['pending', 'approved', 'denied']).optional(),
})
const approvalsDecideInput = z.object({
  approval_id: z.string().min(1),
  decision: z.enum(['approved', 'denied']),
})

/** Factory for the kernel admin ToolDescriptors — pure, deps injected, testable. */
export function createAdminTools(deps: AdminToolDeps): ToolDescriptor[] {
  const name = (id: string) => deps.modules.get(id)?.name ?? id
  const names = (ids: string[]) => ids.map(name).join(', ')
  return [
    {
      name: 'kernel.module_list',
      module: KERNEL_MODULE_ID,
      summary:
        'List all registered module manifests with their activation state, whether each is core (cannot be switched off), the modules it requires and the modules that require it.',
      auditClass: 'read',
      inputSchema: moduleListInput,
      permission: { roles: ['admin'] },
      handler: async () => {
        const manifests = deps.modules.list()
        const result = []
        for (const manifest of manifests) {
          const active = await deps.activations.get(manifest.id)
          result.push({
            id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            ...(manifest.description === undefined ? {} : { description: manifest.description }),
            // Internal = the agent's own machinery, not an owner-facing module card.
            ...(manifest.internal === true ? { internal: true } : {}),
            tools: manifest.tools,
            active,
            core: isCoreModule(manifest),
            requires: manifest.requires ?? [],
            requiredBy: manifests.filter((m) => m.requires?.includes(manifest.id)).map((m) => m.id),
          })
        }
        return result
      },
    },
    {
      name: 'kernel.module_activate',
      module: KERNEL_MODULE_ID,
      summary:
        'Activate a registered module (its tools become executable). Refused while a module it requires is switched off, and for an agent when a person switched this module off (only a person switches it back on).',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof moduleIdInput>) => fact('activity_kernel_module_activate', { module: moduleName(deps.modules, input.module_id) }),
      inputSchema: moduleIdInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const parsed = moduleIdInput.parse(input)
        const manifest = requireManifest(deps.modules, parsed.module_id)
        // Owner, 2026-11-12: a plugin a person switched off is switched back on
        // by a person only — an agent (or service) may switch on what was never
        // switched on, so there is no approval-free way around the switch.
        // A person's own click — the brain acting for them (CB3) is not one.
        if (!isDirectHuman(ctx.principal) && (await moduleSwitchedOff(deps.activations, manifest.id))) {
          throw new KernelError(
            'module_switched_off',
            `${manifest.name} was switched off by a person. Only the owner or an admin can switch it back on, in Settings → Modules.`,
            { module: manifest.id },
          )
        }
        const missing: string[] = []
        for (const id of manifest.requires ?? []) if (!(await deps.activations.get(id))) missing.push(id)
        if (missing.length > 0) {
          throw new KernelError(
            'module_required',
            `${manifest.name} needs ${names(missing)}: switch on ${names(missing)} first.`,
            { module: manifest.id, missing },
          )
        }
        await deps.modules.activate(manifest.id)
        return { module_id: manifest.id, active: true }
      },
    },
    {
      name: 'kernel.module_deactivate',
      module: KERNEL_MODULE_ID,
      summary:
        'Deactivate a registered module (fail closed for its tools; its data is kept). Refused for core modules (the demo seed can be switched off) and while an active module requires it.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof moduleIdInput>) => fact('activity_kernel_module_deactivate', { module: moduleName(deps.modules, input.module_id) }),
      approvalRisk: 'destructive',
      inputSchema: moduleIdInput,
      permission: { roles: ['admin'] },
      handler: async (_ctx, input) => {
        const parsed = moduleIdInput.parse(input)
        const manifest = requireManifest(deps.modules, parsed.module_id)
        if (cannotSwitchOff(manifest)) {
          throw new KernelError(
            'core_module',
            `${manifest.name} is part of the eigenEnterprise core and cannot be switched off.`,
            { module: manifest.id },
          )
        }
        const dependents: string[] = []
        for (const m of deps.modules.list()) {
          if (m.requires?.includes(manifest.id) && (await deps.activations.get(m.id))) dependents.push(m.id)
        }
        if (dependents.length > 0) {
          throw new KernelError(
            'module_required',
            `${names(dependents)} ${dependents.length === 1 ? 'needs' : 'need'} ${manifest.name}: switch off ${names(dependents)} first.`,
            { module: manifest.id, requiredBy: dependents },
          )
        }
        await deps.modules.deactivate(manifest.id)
        return { module_id: manifest.id, active: false }
      },
    },
    {
      name: 'kernel.approvals_list',
      module: KERNEL_MODULE_ID,
      summary: 'List approval requests, optionally filtered by status.',
      auditClass: 'read',
      inputSchema: approvalsListInput,
      // The agent surfaces pending approvals in conversation (phase-3 one-agent:
      // governance lives in the transcript + audit trail, not the role table).
      permission: { roles: ['owner', 'admin', 'agent'] },
      handler: async (_ctx, input) => {
        const parsed = approvalsListInput.parse(input)
        return deps.approvals.list(parsed.status)
      },
    },
    {
      name: 'kernel.approvals_decide',
      module: KERNEL_MODULE_ID,
      summary: 'Approve or deny a pending approval request.',
      auditClass: 'mutate',
      activity: (input: z.infer<typeof approvalsDecideInput>, output?: ApprovalRequest) => {
        const approved = input.decision === 'approved'
        if (!output) return approved ? fact('activity_kernel_approvals_decide_approved_unknown') : fact('activity_kernel_approvals_decide_denied_unknown')
        const action = approvalActionLabel(output.toolName)
        return approved ? fact('activity_kernel_approvals_decide_approved', { action }) : fact('activity_kernel_approvals_decide_denied', { action })
      },
      inputSchema: approvalsDecideInput,
      // Trust-the-transcript (plan/phase-3-one-agent.md, risks on record): the
      // agent executes the owner's conversational yes; decidedBy is audited.
      permission: { roles: ['owner', 'admin', 'agent'] },
      handler: async (ctx, input) => {
        const parsed = approvalsDecideInput.parse(input)
        if (!isDirectHuman(ctx.principal)) {
          // The always-on approval wall: an agent — or the brain acting for a
          // person (CB3) — never decides its own way past it.
          const request = (await deps.approvals.list()).find((r) => r.id === parsed.approval_id)
          if (request && deps.tool(request.toolName)?.approvalAlways === true) {
            throw new KernelError(
              'human_decision_required',
              `${approvalActionLabel(request.toolName)} always waits for a person: the owner or an admin approves or denies it on the approval card.`,
              { approvalId: request.id, tool: request.toolName },
            )
          }
        }
        const decided = await deps.approvals.decide(parsed.approval_id, parsed.decision, ctx.principal.id)
        await announceDecision(deps.eventSink, decided, ctx.principal.id)
        return decided
      },
    },
  ]
}

/** A module by its manifest name ("the Email module"); an unknown id is quoted as given. */
function moduleName(modules: ModuleRegistry, id: string): string {
  const manifest = modules.get(id)
  return manifest ? `the ${manifest.name} module` : `the module “${id}”`
}

/** Loud validation: unknown module ids must fail, never no-op. */
function requireManifest(modules: ModuleRegistry, id: string): ModuleManifest {
  const manifest = modules.get(id)
  if (!manifest) throw new KernelError('unknown_module', `unknown module: ${id}`, { module: id })
  return manifest
}
