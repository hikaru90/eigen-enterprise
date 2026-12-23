import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { randomUUID } from 'node:crypto'
import { fail } from '@sveltejs/kit'
import { SWITCHABLE_INTERNAL_MODULE_IDS } from '$lib/kernel/admin-tools'
import { KernelError } from '$lib/kernel/errors'
import { isCompanyModuleName } from '$lib/kernel/manifest-schema'
import type { ToolContext } from '$lib/kernel/types'
import { requireCapability } from '$lib/server/auth/require-capability'
import { appKernel } from '$lib/server/boot'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { ownerRun } from '$lib/server/website/owner-run'
import { ownerModuleBlurb } from '$lib/shell/module-copy'
import type { ModuleSubscriptionStatus } from '$lib/module-host/subscriptions'
import type { ModuleReleaseStatus } from '$lib/module-host/boot'
import { compareVersions } from '$lib/changelog'
import type { ErrorReport } from '$lib/errors/agent-report'

/**
 * Settings → Modules (called Plugins until 2026-12-24; ids and test ids still say
 * plugin): every module with a sidebar entry — on or off, who needs whom, a
 * switch, the version that runs, and a newer or the previous version of one
 * module installed on its own. The core (the kernel and the internal modules)
 * is one line: it cannot be switched off. Owner and admins only.
 *
 * Every read and switch goes through the kernel registry (kernel.module_list
 * / module_activate / module_deactivate) as the signed-in person — the path
 * the MCP and the agent use — so permission, approvals, audit and events
 * apply. The person's click is their decision: when the approval mode gates
 * a switch-off, the click is recorded as their approval (ownerRun). What the
 * kernel refuses (the core, a plugin another needs) is shown in its words.
 */

const REASON = 'Only the owner or an admin can manage modules.'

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
  /** The release that runs; null for a module without releases of its own (part of the core, or the company's). */
  release: ModuleRelease | null
  /** Its event subscriptions (kernel.module_subscriptions); null when it listens to none. */
  events: PluginEvents | null
}

/** What runs of an official module, and the older version "Go back" returns to (null = none). */
export type ModuleRelease = { version: string; back: string | null }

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
export /** `kept`: the company's books, which the law asks to keep: never deleted here. */
type RemovedModuleData = { moduleId: string; tables: number; bytes: number; kept: boolean }

export type PluginsData = {
  plugins: PluginRow[]
  core: { id: string; name: string; release: ModuleRelease | null }[]
  removedData: RemovedModuleData[]
}

/** kernel.module_release_status, reduced to what the page shows. */
function releasesOf(status: ModuleReleaseStatus): Map<string, ModuleRelease> {
  const out = new Map<string, ModuleRelease>()
  for (const { id, loaded, recorded } of status.modules) {
    if (!loaded) continue
    const previous = recorded?.version === loaded.version ? recorded.previousVersion : null
    out.set(id, {
      version: loaded.version,
      back: previous !== null && compareVersions(previous, loaded.version) < 0 ? previous : null,
    })
  }
  return out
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
    modules: { moduleId: string; tables: number; bytes: number; installed: boolean; bookkeeping: boolean }[]
  }
  const subscriptions = (await kernel.registry.execute('kernel.module_subscriptions', {}, personCtx(user))) as {
    modules: ModuleSubscriptionStatus[]
  }
  const releases = releasesOf(
    (await kernel.registry.execute('kernel.module_release_status', {}, personCtx(user))) as ModuleReleaseStatus,
  )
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
    // A switchable internal module (a makers' former hub, the demo seed) is listed as a plugin while it
    // is on, so an admin can switch it off here; once off it is gone from this page.
    plugins: listed
      .filter((m) => !m.core || (m.active && SWITCHABLE_INTERNAL_MODULE_IDS.has(m.id)))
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
        release: releases.get(m.id) ?? null,
        events: eventsOf.get(m.id) ?? null,
      })),
    // The makers' former hubs and the demo company seed are internal but switched on only where someone
    // switched them on: on, they are plugins above; off, they are not part of this company's core.
    core: listed
      .filter((m) => m.core && !SWITCHABLE_INTERNAL_MODULE_IDS.has(m.id))
      .map((m) => ({ id: m.id, name: m.name, release: releases.get(m.id) ?? null })),
    removedData: stored.modules
      .filter((d) => !d.installed)
      .map((d) => ({ moduleId: d.moduleId, tables: d.tables, bytes: d.bytes, kept: d.bookkeeping })),
  }
}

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
        attempted: `Switching a module ${action === 'activate' ? 'on' : 'off'} (Settings → Modules)`,
        nextSteps: [
          'The form sent no module_id: a bug in the Settings → Modules form (src/routes/(nucleus)/settings/modules/+page.svelte).',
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
          attempted: `Switching the module ${moduleId} ${action === 'activate' ? 'on' : 'off'} (Settings → Modules)`,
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
          attempted: `Deleting the stored data of the removed module ${moduleId} (Settings → Modules)`,
          tool: 'kernel.module_data_delete',
          input,
          plain: (e) => (e as Error).message,
        }),
      })
    }
    throw err
  }
}

/**
 * The newest released version of every official module that runs, where it is newer than what runs.
 * Asked only on the person's click: each module is one request to where it releases. A module that
 * could not be asked is named with its reason; the others still answer.
 */
async function checkVersions({ locals }: Parameters<Actions[string]>[0]) {
  const { user } = await requireCapability(locals, 'modules.manage', REASON)
  const kernel = await appKernel()
  const releases = releasesOf(
    (await kernel.registry.execute('kernel.module_release_status', {}, personCtx(user))) as ModuleReleaseStatus,
  )
  const newer: Record<string, string> = {}
  const failed: Record<string, ErrorReport> = {}
  await Promise.all(
    [...releases].map(async ([id, release]) => {
      try {
        const { released } = (await kernel.registry.execute(
          'kernel.module_release_available',
          { id },
          personCtx(user),
        )) as { released: string[] }
        const newest = released.at(-1)
        if (newest !== undefined && compareVersions(newest, release.version) > 0) newer[id] = newest
      } catch (err) {
        failed[id] = errorReport(err, {
          attempted: `Looking for a newer version of the module ${id} (Settings → Modules)`,
          tool: 'kernel.module_release_available',
          input: { id },
          plain: (e) => (e as Error).message,
        })
      }
    }),
  )
  return { action: 'checkVersions' as const, ok: true as const, newer, failed }
}

/** Installs a version of one module, or goes back to the one before: the click is the person's approval. */
async function changeVersion(action: 'install' | 'goBack', { locals, request }: Parameters<Actions[string]>[0]) {
  const { user } = await requireCapability(locals, 'modules.manage', REASON)
  const body = await request.formData()
  const moduleId = (body.get('module_id') ?? '').toString()
  const tool = action === 'install' ? 'kernel.module_release_install' : 'kernel.module_release_rollback'
  const input = action === 'install' ? { id: moduleId, version: (body.get('version') ?? '').toString() } : { id: moduleId }
  try {
    const { version } = await ownerRun<{ version: string }>(user, tool, input)
    return { action, moduleId, ok: true as const, version }
  } catch (err) {
    // A release that could not be downloaded, verified or loaded is the module's own refusal (a plain
    // Error in its words): the version that ran before still runs, and the page says why on the module.
    return fail(err instanceof KernelError ? err.toProblemJson().status : 502, {
      action,
      moduleId,
      ...errorReport(err, {
        attempted: `${action === 'install' ? 'Installing another version of' : 'Going back to the previous version of'} the module ${moduleId} (Settings → Modules)`,
        tool,
        input,
        plain: (e) => (e as Error).message,
      }),
    })
  }
}

export const actions: Actions = {
  checkVersions,
  install: (event) => changeVersion('install', event),
  goBack: (event) => changeVersion('goBack', event),
  activate: (event) => flip('activate', event),
  deactivate: (event) => flip('deactivate', event),
  deleteData,
}
