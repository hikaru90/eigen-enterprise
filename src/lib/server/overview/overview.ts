import { isStoredFact, wordFact } from '$lib/i18n/stored-fact'
import { getLocale } from '$lib/paraglide/runtime'
import { ownerModuleBlurb } from '$lib/shell/module-copy'
import { z } from 'zod'
import { m } from '$lib/paraglide/messages.js'
import { approvalRequestLabel } from '$lib/chat/approval-copy'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'

/**
 * The owner's overview: which module is active, and where the work can be seen.
 * Read-only by construction — every source is a read tool or a store read.
 * Detail stays in the chat; this is the calm index of results.
 */

export type OverviewResult = { label: string; detail: string | null; href: string | null }
export type OverviewCount = { label: string; value: number }

export type ModuleOverview = {
  id: string
  name: string
  description: string
  active: boolean
  results: OverviewResult[]
  /** What the results are, in the owner's words (e.g. "Pages"); each source declares it. */
  resultsTitle: string
  /** Key numbers for the dashboard card (structured; never parsed from labels). */
  counts: OverviewCount[]
  /** A plain sentence when results can't be shown (never server error text). */
  note: string | null
  /** A module it requires is not on this server (e.g. Recap without the chat gateway's Telegram bot): it cannot be switched on here. */
  unavailable: boolean
}

export type OverviewAction = { at: string; text: string; ok: boolean }
/** `by`: who asked, where that is a person or a co-worker. */
export type OverviewApproval = { id: string; text: string; by?: string }

export type Overview = {
  modules: ModuleOverview[]
  actions: OverviewAction[]
  approvals: OverviewApproval[]
}

/** The read side of the kernel registry the overview needs. */
export type OverviewRegistry = {
  get(name: string): ToolDescriptor | undefined
  execute(name: string, input: unknown, ctx: ToolContext): Promise<unknown>
}

export type ResultSourceDeps = { registry: OverviewRegistry; ctx: ToolContext }
export type ResultSource = (
  deps: ResultSourceDeps,
) => Promise<
  Pick<ModuleOverview, 'results' | 'note' | 'resultsTitle'> & { counts?: OverviewCount[] }
>

export type AuditEventRow = { ts: string; payload: unknown }
export type PendingApprovalRow = { id: string; toolName: string; input: unknown; by?: string }

export type OverviewDeps = {
  manifests: ModuleManifest[]
  activations: Map<string, boolean>
  registry: OverviewRegistry
  ctx: ToolContext
  /** Owner/admin: only they read module results through the kernel. */
  canReadResults: boolean
  resultSources: Record<string, ResultSource>
  recentToolEvents: () => Promise<AuditEventRow[]>
  pendingApprovals: () => Promise<PendingApprovalRow[]>
}

// ─── website (contract: website.app_list — apps are the module's results) ────

export const APP_LIST_TOOL = 'website.app_list'

const appListOutput = z.object({
  managed: z.boolean(),
  services: z.array(
    z.object({
      name: z.string(),
      status: z.enum(['healthy', 'deploying', 'failed']),
    }),
  ),
})

export type JourneyStatus = 'not_started' | 'in_progress' | 'done'

const journeyLabel: Record<JourneyStatus, () => string> = {
  not_started: () => m.overview_journey_not_started(),
  in_progress: () => m.overview_journey_in_progress(),
  done: () => m.overview_journey_done(),
}

export function websiteResultSource(journeyStatus: () => Promise<JourneyStatus>): ResultSource {
  return async ({ registry, ctx }) => {
    const status = await journeyStatus()
    // cbf80678 (owner 2026-12-03): a setup that never started is not advertised —
    // the founding journey only shows once the owner asked for it.
    const journey: OverviewResult[] =
      status === 'not_started' ? [] : [{ label: m.overview_website_setup(), detail: journeyLabel[status](), href: null }]
    if (!registry.get(APP_LIST_TOOL)) {
      return { resultsTitle: m.overview_apps(), results: journey, note: m.overview_apps_unavailable() }
    }
    const list = appListOutput.parse(await registry.execute(APP_LIST_TOOL, {}, ctx))
    const apps = list.services.map((s) => ({
      label: s.name,
      detail:
        s.status === 'healthy' ? m.overview_app_healthy() : s.status === 'deploying' ? m.overview_app_deploying() : m.overview_app_failed(),
      href: `/m/website/apps/${s.name}`,
    }))
    const healthy = list.services.filter((s) => s.status === 'healthy').length
    return {
      resultsTitle: m.overview_apps(),
      results: [...journey, ...apps],
      counts: [
        { label: m.overview_apps(), value: list.services.length },
        { label: m.overview_app_healthy(), value: healthy },
      ],
      note: list.services.length === 0 ? m.overview_no_apps() : null,
    }
  }
}

// ─── email (owlery.status) — only the sender address ever leaves here ───────

const owleryStatusOutput = z.union([
  z.object({ configured: z.literal(false) }),
  z.object({ configured: z.literal(true), sender: z.string(), senderVerified: z.boolean() }),
])

/** Every email row links into the Email area, where each state has its next step. */
export const EMAIL_HREF = '/m/email'

export const owleryResultSource: ResultSource = async ({ registry, ctx }) => {
  const status = owleryStatusOutput.parse(await registry.execute('owlery.status', {}, ctx))
  if (!status.configured)
    return {
      resultsTitle: m.overview_sender(),
      results: [{ label: m.overview_email_set_up(), detail: m.overview_email_not_connected(), href: EMAIL_HREF }],
      note: null,
    }
  return {
    resultsTitle: m.overview_sender(),
    results: [
      {
        label: status.sender,
        detail: status.senderVerified ? m.overview_email_ready() : m.overview_email_sender_unverified(),
        href: EMAIL_HREF,
      },
    ],
    note: null,
  }
}

// ─── assembly ────────────────────────────────────────────────────────────────

const auditPayload = z.object({
  tool: z.string(),
  ok: z.boolean(),
  activity: z.string().optional(),
  activityFact: z.unknown().optional(),
})

/**
 * LEGACY PATH ONLY: tool.executed events recorded before tools declared an
 * `activity` (or whose activity broke its contract) have no plain sentence.
 * They are shown honestly as "<Module name>: <tool name>" — never the
 * developer summary, never a guess.
 */
function legacyToolText(deps: OverviewDeps, tool: string): string {
  const moduleId = deps.registry.get(tool)?.module
  const manifest = deps.manifests.find((m) => m.id === moduleId)
  return manifest ? `${manifest.name}: ${tool}` : tool
}

export type ModuleOverviewDeps = Pick<
  OverviewDeps,
  'registry' | 'ctx' | 'canReadResults' | 'resultSources'
> & {
  /** Whether a module is registered on this server's kernel (a required one may not be). */
  isRegistered: (moduleId: string) => boolean
}

/** One module's entry: identity, activation, and its results when readable. */
export async function moduleOverview(
  manifest: ModuleManifest,
  active: boolean,
  deps: ModuleOverviewDeps,
): Promise<ModuleOverview> {
  const base = {
    id: manifest.id,
    name: manifest.name,
    description: ownerModuleBlurb(manifest.id, manifest.description ?? ''),
    active,
    unavailable: (manifest.requires ?? []).some((id) => !deps.isRegistered(id)),
  }
  const source = deps.resultSources[manifest.id]
  if (!active || !source)
    return { ...base, resultsTitle: m.overview_results(), results: [], counts: [], note: null }
  if (!deps.canReadResults) {
    return {
      ...base,
      resultsTitle: m.overview_results(),
      results: [],
      counts: [],
      note: m.overview_owner_only(),
    }
  }
  const { results, note, counts, resultsTitle } = await source({
    registry: deps.registry,
    ctx: deps.ctx,
  })
  // A source without numbers simply has none to show.
  return { ...base, resultsTitle, results, note, counts: counts ?? [] }
}

export async function buildOverview(deps: OverviewDeps): Promise<Overview> {
  const modules: ModuleOverview[] = []
  const registered = new Set(deps.manifests.map((m) => m.id))
  const isRegistered = (id: string) => registered.has(id)
  for (const manifest of deps.manifests) {
    // Internal modules are the agent's own machinery: no owner-facing card.
    if (manifest.internal === true) continue
    modules.push(
      await moduleOverview(manifest, deps.activations.get(manifest.id) === true, { ...deps, isRegistered }),
    )
  }

  const actions: OverviewAction[] = []
  for (const row of await deps.recentToolEvents()) {
    const payload = auditPayload.safeParse(row.payload)
    if (!payload.success) throw new Error(`malformed tool.executed audit payload at ${row.ts}`)
    // A stored fact is worded in the reader's language; an older event keeps its English line.
    const fact = payload.data.activityFact
    const text = isStoredFact(fact) ? wordFact(fact, getLocale()) : (payload.data.activity ?? legacyToolText(deps, payload.data.tool))
    actions.push({ at: row.ts, text, ok: payload.data.ok })
  }

  const approvals = (await deps.pendingApprovals()).map((req) => ({
    id: req.id,
    text: approvalRequestLabel(req),
    ...(req.by ? { by: req.by } : {}),
  }))

  return { modules, actions, approvals }
}
