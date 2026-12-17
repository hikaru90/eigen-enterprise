import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { randomUUID } from 'node:crypto'
import { fail } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { isCompanyModuleName } from '$lib/kernel/manifest-schema'
import type { ToolContext } from '$lib/kernel/types'
import { requireCapability } from '$lib/server/auth/require-capability'
import { appKernel } from '$lib/server/boot'
import { DEMO_MODULE_ID } from '$lib/server/demo/guest-access'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { ownerRun } from '$lib/server/website/owner-run'
import { ownerModuleBlurb } from '$lib/shell/module-copy'
import type { ModuleSubscriptionStatus } from '$lib/module-host/subscriptions'

/**
 * Settings → Plugins (owner, 2026-11-12: "everything is a plugin"): every
 * plugin the kernel knows — each module with a sidebar entry — on or off, who
 * needs whom, and a switch. The core (the kernel and the internal modules)
 * is one line: it cannot be switched off. Owner and admins only.
 *
 * Every read and switch goes through the kernel registry (kernel.module_list
 * / module_activate / module_deactivate) as the signed-in person — the path
 * the MCP and the agent use — so permission, approvals, audit and events
 * apply. The person's click is their decision: when the approval mode gates
 * a switch-off, the click is recorded as their approval (ownerRun). What the
 * kernel refuses (the core, a plugin another needs) is shown in its words.
 */

/** The module hub's id (an official module loaded from its bundle: the core does not import it). */
const MODULE_HUB_MODULE_ID = 'module-hub'
/** The makers' other hubs' ids (official modules on the SDK: the core does not import them either). */
const CONTRIBUTE_HUB_MODULE_ID = 'contribute-hub'
const TRACE_HUB_MODULE_ID = 'trace-hub'
const CONNECT_HUB_MODULE_ID = 'connect-hub'

const REASON = 'Only the owner or an admin can switch plugins on and off.'

/** What kernel.module_list answers per module. */
type ListedModule = {
  id: string
  name: string
  version: string
  description?: string
  internal?: true
  tools: string[]
  active: boolean
  core: boolean
  requires: string[]
  requiredBy: string[]
}

/**
 * Where a plugin comes from. Official plugins ship with eigenEnterprise and
 * are only ever switched on or off (never removed or edited); a company's own
 * plugins are added alongside them (phase-extensions) — not built yet, so the
 * kernel knows only official ones today.
 */
export type PluginOrigin = 'official' | 'company'

export type PluginRef = { id: string; name: string; active: boolean }

export type PluginRow = {
  id: string
  name: string
  version: string
  /** The owner-facing one-liner; null when the module has none. */
  description: string | null
  origin: PluginOrigin
  active: boolean
  /** The agent tools it brings: switched off, the agent can no longer use them. */
  tools: string[]
  /** Plugins it needs switched on. */
  requires: PluginRef[]
  /** Plugins that need it. */
  requiredBy: PluginRef[]
  /**
   * It needs a module this server does not run (not registered, e.g. chat-gateway, which registers only where it is
   * already on): it cannot be switched on here (wish ab07738a).
   */
  unavailable: boolean
  /** Its event subscriptions (kernel.module_subscriptions); null when it listens to none. */
  events: PluginEvents | null
}

/** One line of a plugin's event delivery: what it listens to, how far behind it is, what fails. */
export type PluginEvents = {
  types: number
  waiting: number
  waitingCapped: boolean
  failing: { attempts: number; error: string | null } | null
  dropped: number
}

/**
 * A removed plugin's own tables (plan/phase-module-tables.md T3): kept when it was removed, deleted
 * only here (or with kernel.module_data_delete), for good.
 */
export type RemovedModuleData = { moduleId: string; tables: number; bytes: number }

export type PluginsData = {
  plugins: PluginRow[]
  core: { id: string; name: string }[]
  removedData: RemovedModuleData[]
}

function personCtx(user: { id: string }): ToolContext {
  // Callers passed requireCapability first: owner or admin.
  return { principal: { id: user.id, kind: 'human', roles: ['admin'] }, requestId: randomUUID() }
}

export const load: PageServerLoad = async ({ locals }): Promise<PluginsData> => {
  const { user } = await requireCapability(locals, 'modules.manage', REASON)
  const kernel = await appKernel()
  const listed = (await kernel.registry.execute(
    'kernel.module_list',
    {},
    personCtx(user),
  )) as ListedModule[]
  const stored = (await kernel.registry.execute('kernel.module_data_list', {}, personCtx(user))) as {
    modules: { moduleId: string; tables: number; bytes: number; installed: boolean }[]
  }
  const subscriptions = (await kernel.registry.execute('kernel.module_subscriptions', {}, personCtx(user))) as {
    modules: ModuleSubscriptionStatus[]
  }
  const eventsOf = new Map(
    subscriptions.modules.map((s): [string, PluginEvents] => [
      s.id,
      {
        types: s.types.length,
        waiting: s.waiting,
        waitingCapped: s.waitingCapped,
        failing: s.failing ? { attempts: s.failing.attempts, error: s.failing.error } : null,
        dropped: s.dropped,
      },
    ]),
  )
  const byId = new Map(listed.map((m) => [m.id, m]))
  // A required module the kernel has not registered (a boot stage that is off) is named by its id, and off.
  const ref = (id: string): PluginRef => ({
    id,
    name: byId.get(id)?.name ?? id,
    active: byId.get(id)?.active === true,
  })
  return {
    plugins: listed
      .filter((m) => !m.core)
      .map((m) => ({
        id: m.id,
        name: m.name,
        version: m.version,
        description: ownerModuleBlurb(m.id, m.description ?? '') || null,
        // A company module (U2) owns the x- id space; everything else ships with eigenEnterprise.
        origin: isCompanyModuleName(m.id) ? 'company' : 'official',
        active: m.active,
        tools: m.tools,
        requires: m.requires.map(ref),
        requiredBy: m.requiredBy.map(ref),
        unavailable: m.requires.some((id) => !byId.has(id)),
        events: eventsOf.get(m.id) ?? null,
      })),
    // The central Contribute board, the sign-in relay, the module hub and the demo company seed are internal but
    // switched on only on one install each (the owner's, the demo box): where they are off, they
    // are not part of this company's core.
    core: listed
      .filter((m) => m.core && (m.active || !OFF_UNLESS_SWITCHED_ON.has(m.id)))
      .map((m) => ({ id: m.id, name: m.name })),
    removedData: stored.modules
      .filter((d) => !d.installed)
      .map((d) => ({ moduleId: d.moduleId, tables: d.tables, bytes: d.bytes })),
  }
}

const OFF_UNLESS_SWITCHED_ON: ReadonlySet<string> = new Set([
  CONNECT_HUB_MODULE_ID,
  CONTRIBUTE_HUB_MODULE_ID,
  MODULE_HUB_MODULE_ID,
  TRACE_HUB_MODULE_ID,
  DEMO_MODULE_ID,
])

type SwitchAction = 'activate' | 'deactivate'

const TOOLS: Record<SwitchAction, string> = {
  activate: 'kernel.module_activate',
  deactivate: 'kernel.module_deactivate',
}

async function flip(action: SwitchAction, { locals, request }: Parameters<Actions[string]>[0]) {
  const { user } = await requireCapability(locals, 'modules.manage', REASON)
  const moduleId = (await request.formData()).get('module_id')
  if (typeof moduleId !== 'string' || moduleId === '') {
    return fail(400, {
      action,
      moduleId: null,
      ...refusalReport(m.settings_modules_choose_plugin(), {
        attempted: `Switching a plugin ${action === 'activate' ? 'on' : 'off'} (Settings → Plugins)`,
        nextSteps: [
          'The form sent no module_id: a bug in the Settings → Plugins form (src/routes/(nucleus)/settings/modules/+page.svelte).',
        ],
      }),
    })
  }
  try {
    await ownerRun(user, TOOLS[action], { module_id: moduleId })
    return { action, moduleId, ok: true as const }
  } catch (err) {
    if (err instanceof KernelError) {
      return fail(err.toProblemJson().status, {
        action,
        moduleId,
        ...errorReport(err, {
          attempted: `Switching the plugin ${moduleId} ${action === 'activate' ? 'on' : 'off'} (Settings → Plugins)`,
          tool: TOOLS[action],
          input: { module_id: moduleId },
          plain: (e) => (e as Error).message,
        }),
      })
    }
    throw err
  }
}

/** Deletes a removed plugin's stored tables: the person confirmed in the page; the tool checks it again. */
async function deleteData({ locals, request }: Parameters<Actions[string]>[0]) {
  const { user } = await requireCapability(locals, 'modules.manage', REASON)
  const body = await request.formData()
  const moduleId = (body.get('module_id') ?? '').toString()
  const confirm = (body.get('confirm') ?? '').toString()
  const input = { module_id: moduleId, confirm }
  try {
    await ownerRun(user, 'kernel.module_data_delete', input)
    return { action: 'deleteData' as const, moduleId, ok: true as const }
  } catch (err) {
    if (err instanceof KernelError) {
      return fail(err.toProblemJson().status, {
        action: 'deleteData' as const,
        moduleId,
        ...errorReport(err, {
          attempted: `Deleting the stored data of the removed plugin ${moduleId} (Settings → Plugins)`,
          tool: 'kernel.module_data_delete',
          input,
          plain: (e) => (e as Error).message,
        }),
      })
    }
    throw err
  }
}

export const actions: Actions = {
  activate: (event) => flip('activate', event),
  deactivate: (event) => flip('deactivate', event),
  deleteData,
}
