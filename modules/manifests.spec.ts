import { describe, expect, it, vi } from 'vitest'

vi.mock('$env/dynamic/private', () => ({ default: {}, env: {} }))

import { InMemoryApprovalModeStore, InMemoryApprovalStore } from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { MODULE_MERGES } from '$lib/kernel/module-merge'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import type { ToolContext } from '$lib/kernel/types'
import { getPort } from '$lib/module-host/ports'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolDescriptor } from '$lib/kernel/types'
import { bindCoreOfficialHost, officialSdkHosting, officialSdkServer } from '$lib/module-host/official-sdk'
import { loadOfficialDefinition, officialManifestsFromSource, registerOfficialModulesFromSource } from '$lib/module-host/source'
import { EeClient } from '$lib/server/ee/client'
import {
  APPROVAL_REQUIRED_TOOLS,
  buildKernel,
  ensureSystemModulesActive,
  liveOwnerMessenger,
  moduleManifests,
  SYSTEM_MODULE_IDS,
} from './index'

// Website left for its own repo (hikaru90/ee-mod-website, modules.lock.json): its manifest and tools
// are its verified bundle's.
const website = await loadOfficialDefinition('website')
const websiteManifest = website.manifest as ModuleManifest
/** The agent-callable app tools that change the server (D11): the pinned cut, as the website repo declares it (apps/manifest.ts). */
const APP_AGENT_GATED_TOOLS = ['website.app_deploy', 'website.app_env_set', 'website.app_env_delete'] as const
/** The website bundle's substrate tools on the core's server service, over `client` (as the host binds them). */
async function substrateTools(client: EeClient): Promise<ToolDescriptor[]> {
  bindCoreOfficialHost()
  const ctx = { moduleId: 'website', server: { ...officialSdkServer(), ee: () => client }, hosting: officialSdkHosting(client) }
  return ((await website.tools(ctx)) as ToolDescriptor[]).filter((t) => t.name.startsWith('substrate.'))
}

/** Plan/phase-platform.md step 1: the merged module cut. */

function kernel() {
  const activations = new InMemoryActivationStore()
  const k = buildKernel({
    activations,
    eventSink: new InMemoryEventSink(),
    approvalStore: new InMemoryApprovalStore(),
    approvalMode: new InMemoryApprovalModeStore('ask'),
    vcsCommitter: null,
  })
  return { kernel: k, activations }
}

/** The kernel as boot leaves it: the official modules (Contacts …) loaded, as the loader loads their bundles. */
async function bootedKernel() {
  const k = kernel()
  await registerOfficialModulesFromSource(k.kernel)
  return k
}

/** Every tool name that existed before the merge, with its old owning module. */
const PRE_MERGE_TOOLS: Record<string, string[]> = {
  website: [
    'website.create_page',
    'website.update_page',
    'website.publish_page',
    'website.get_page',
    'website.list_pages',
    'website.site_info',
  ],
  substrate: [
    'substrate.status',
    'substrate.backup_status',
    'substrate.domain_add',
    'substrate.domain_remove',
    'substrate.app_remove',
    'substrate.secret_set',
  ],
  github: [
    'github.status',
    'github.repos_list',
    'github.app_create',
    'github.app_deploy',
    'github.auto_deploy',
  ],
  email: ['email.send_mail'],
  owlery: ['owlery.status'],
  repo: ['repo.worktree_create', 'repo.run', 'repo.write_file', 'repo.read_file', 'repo.merge'],
  roadmap: ['roadmap.list_items', 'roadmap.add_item', 'roadmap.update_item'],
}

describe('chat-gateway.owner-messenger (the recap, an official module, sends through it)', () => {
  it('every kernel provides it from the chat gateway; it is available while the chat gateway is on', async () => {
    const { activations } = kernel()
    await activations.set('chat-gateway', true)
    const port = await getPort<{ sendText: unknown; allowlist: unknown }>('chat-gateway.owner-messenger', activations)
    expect(typeof port.sendText).toBe('function')
    expect(typeof port.allowlist).toBe('function')
    await activations.set('chat-gateway', false)
    await expect(getPort('chat-gateway.owner-messenger', activations)).rejects.toMatchObject({
      code: 'port_unavailable',
    })
  })

  it('no TELEGRAM_BOT_TOKEN: providing needs none; the send fails loud at delivery', async () => {
    const live = liveOwnerMessenger({})
    await expect(live.sendText('200', 'hi')).rejects.toThrow(/TELEGRAM_BOT_TOKEN is not set/)
  })
})

describe('merged module manifests', () => {
  it('owner-facing modules carry a plain name and a one-line description', () => {
    // Website is an official module from its own repo: its manifest from the locked bundle.
    const byId = new Map([...moduleManifests, websiteManifest].map((m) => [m.id, m]))
    expect(byId.get('website')).toMatchObject({
      name: 'Website',
      description: 'Your apps, services and site: link GitHub repos, deploy, domains, logs.',
    })
    expect(byId.get('email')?.name).toBe('Email')
    for (const m of moduleManifests) {
      expect(m.description).toBeDefined()
      expect(m.description).not.toContain('\n')
    }
  })

  it('the orchestrator, members, coworkers, contribute, traces, contribute-hub, trace-hub, connect-hub, module-hub, domains, demo and company-modules modules are internal (no owner-facing card); the others are not', async () => {
    const { kernel: k } = await bootedKernel()
    // Official modules (demo, module-hub; loaded from their bundles) register after the static cut, so compare as a set.
    expect(k.modules.list().filter((m) => m.internal === true).map((m) => m.id).sort()).toEqual([
      'orchestrator',
      'members',
      'coworkers',
      'contribute',
      'traces',
      'contribute-hub',
      'trace-hub',
      'connect-hub',
      'module-hub',
      'domains',
      'demo',
      'company-modules',
    ].sort())
  })

  it('the module hub is never self-seeded: it stays off until the owner switches it on, like the contribute hub', async () => {
    const { kernel: k, activations } = await bootedKernel()
    expect(k.modules.get('module-hub')).toBeTruthy()
    await ensureSystemModulesActive(k)
    expect(SYSTEM_MODULE_IDS as readonly string[]).not.toContain('module-hub')
    expect(await activations.get('module-hub')).toBe(false)
  })

  it('the demo module is never self-seeded: off on every company (its tools fail closed) until the owner switches it on', async () => {
    const { kernel: k, activations } = await bootedKernel()
    await ensureSystemModulesActive(k)
    expect(SYSTEM_MODULE_IDS as readonly string[]).not.toContain('demo')
    expect(await activations.get('demo')).toBe(false)
    const owner: ToolContext = {
      principal: { id: 'u-owner', kind: 'human', roles: ['admin', 'member'] },
      requestId: 'r-demo',
    }
    for (const name of ['demo.status', 'demo.seed_company']) {
      expect(await k.modules.isToolActive(name)).toBe(false)
      await expect(k.registry.execute(name, {}, owner)).rejects.toMatchObject({
        code: 'module_inactive',
      })
    }
  })

  it('demo.seed_company waits on the approval mode once the demo module is on; a member may not call it at all', async () => {
    const { kernel: k, activations } = await bootedKernel()
    await activations.set('demo', true)
    // An official module: gated by its manifest's approvalGated (the seed and guest access).
    expect(k.registry.isDynamicallyGated('demo.seed_company')).toBe(true)
    expect(k.registry.isDynamicallyGated('demo.guest_access_set')).toBe(true)
    expect(k.registry.isDynamicallyGated('demo.status')).toBe(false)
    const owner: ToolContext = {
      principal: { id: 'u-owner', kind: 'human', roles: ['admin', 'member'] },
      requestId: 'r-demo',
    }
    await expect(k.registry.execute('demo.seed_company', {}, owner)).rejects.toMatchObject({
      code: 'approval_required',
    })
    const member: ToolContext = {
      principal: { id: 'u-m', kind: 'human', roles: ['member'] },
      requestId: 'r-demo',
    }
    for (const name of ['demo.status', 'demo.seed_company']) {
      await expect(k.registry.execute(name, {}, member)).rejects.toMatchObject({
        code: 'permission_denied',
      })
    }
  })

  it('the contribute hub is never self-seeded: it stays off (its tools fail closed) until the owner switches it on', async () => {
    const { kernel: k, activations } = await bootedKernel()
    await ensureSystemModulesActive(k)
    await ensureSystemModulesActive(k)
    expect(SYSTEM_MODULE_IDS as readonly string[]).not.toContain('contribute-hub')
    expect(await activations.get('contribute-hub')).toBe(false)
    expect(await k.modules.isToolActive('contribute_hub.list')).toBe(false)
    const agent: ToolContext = {
      principal: { id: 'agent', kind: 'agent', roles: ['agent'] },
      requestId: 'r-hub',
    }
    await expect(k.registry.execute('contribute_hub.list', {}, agent)).rejects.toMatchObject({
      code: 'module_inactive',
    })
    await activations.set('contribute-hub', true)
    expect(await k.modules.isToolActive('contribute_hub.get')).toBe(true)
  })

  it('no retired module id remains a module', () => {
    const ids = moduleManifests.map((m) => m.id)
    for (const retired of ['substrate', 'github', 'owlery', 'repo', 'dev-agent', 'roadmap']) {
      expect(ids).not.toContain(retired)
    }
  })

  it('every pre-merge tool name still exists, owned by the module it was merged into', async () => {
    const { kernel: k } = await bootedKernel()
    const mergedInto = new Map<string, string>()
    for (const [target, parts] of Object.entries(MODULE_MERGES)) {
      for (const part of parts) mergedInto.set(part, target)
    }
    for (const [oldModule, names] of Object.entries(PRE_MERGE_TOOLS)) {
      for (const name of names) {
        expect(k.registry.get(name)?.module, name).toBe(mergedInto.get(oldModule))
      }
    }
  })

  it('declares who needs whom: Calls needs Messages, and every requirement names a known module', async () => {
    // Calls and Messages are official modules: their manifests come from source.
    const official = (await officialManifestsFromSource()).filter((m) => m.id === 'calls' || m.id === 'messages')
    const calls = official.find((m) => m.id === 'calls')
    const ids = new Set<string>([...moduleManifests, ...official].map((m) => m.id))
    expect(calls?.requires).toEqual(['messages'])
    expect(ids.has('messages')).toBe(true)
    for (const m of [...moduleManifests, ...official])
      for (const id of m.requires ?? []) expect(ids.has(id), `${m.id} requires ${id}`).toBe(true)
  })

  it('through the kernel: the core stays on, Messages waits for Calls, and every plugin can be switched off', async () => {
    const { kernel: k, activations } = await bootedKernel()
    const { registerAdminTools } = await import('$lib/kernel/admin-bootstrap')
    await registerAdminTools(k)
    await ensureSystemModulesActive(k)
    const owner: ToolContext = {
      principal: { id: 'owner', kind: 'human', roles: ['admin'] },
      requestId: 'r-off',
    }
    await k.approvalMode.set('allow_all', 'owner') // past the approval gate: the refusals are the kernel's own
    const off = (id: string) =>
      k.registry.execute('kernel.module_deactivate', { module_id: id }, owner)
    await expect(off('members')).rejects.toMatchObject({ code: 'core_module' })
    await expect(off('messages')).rejects.toMatchObject({
      code: 'module_required',
      details: { requiredBy: ['calls'] },
    })
    await expect(off('drive')).rejects.toMatchObject({
      code: 'module_required',
      details: { requiredBy: ['repos'] },
    })
    for (const id of [
      'calls',
      'messages',
      'website',
      'email',
      'brand',
      'memory',
      'repos',
      'drive',
      'contacts',
      'calendar',
      'assistant',
    ])
      await off(id)
    for (const id of [
      'calls',
      'messages',
      'website',
      'email',
      'brand',
      'memory',
      'repos',
      'drive',
      'contacts',
      'calendar',
      'assistant',
    ])
      expect(await activations.get(id), id).toBe(false)
    expect(await activations.get('members')).toBe(true)
  })

  it('boot seeds the plugins on once: one the owner switched off stays off; the core is always switched back on', async () => {
    const { kernel: k, activations } = await bootedKernel()
    await ensureSystemModulesActive(k)
    await activations.set('email', false)
    await activations.set('members', false)
    await ensureSystemModulesActive(k)
    expect(await activations.get('email')).toBe(false)
    expect(await activations.get('members')).toBe(true)
    expect(await activations.get('website')).toBe(true)
  })

  it('the Assistant is an official plugin: its conversation and follow-up tools, switched off by a person it stays off — the agent cannot switch it back on', async () => {
    const assistant = moduleManifests.find((m) => m.id === 'assistant')
    expect(assistant).toMatchObject({ name: 'Your company brain', tools: ['assistant.conversation_list', 'assistant.conversation_get', 'assistant.conversation_rename', 'assistant.conversation_compact', 'assistant.follow_up_schedule', 'assistant.follow_up_list', 'assistant.follow_up_cancel'] })
    expect(assistant?.internal).toBeUndefined()
    const { kernel: k, activations } = kernel()
    const { registerAdminTools } = await import('$lib/kernel/admin-bootstrap')
    await registerAdminTools(k)
    await ensureSystemModulesActive(k)
    const owner: ToolContext = {
      principal: { id: 'owner', kind: 'human', roles: ['admin'] },
      requestId: 'r-a-off',
    }
    const agent: ToolContext = {
      principal: { id: 'orchestrator', kind: 'agent', roles: ['admin', 'agent'] },
      requestId: 'r-a-on',
    }
    await k.approvalMode.set('allow_all', 'owner')
    await k.registry.execute('kernel.module_deactivate', { module_id: 'assistant' }, owner)
    await expect(
      k.registry.execute('kernel.module_activate', { module_id: 'assistant' }, agent),
    ).rejects.toMatchObject({ code: 'module_switched_off' })
    expect(await activations.get('assistant')).toBe(false)
    await ensureSystemModulesActive(k)
    expect(await activations.get('assistant')).toBe(false)
  })

  it('every approval-gated tool is registered (no stale name in APPROVAL_REQUIRED_TOOLS)', async () => {
    const { kernel: k } = await bootedKernel()
    const { registerAdminTools } = await import('$lib/kernel/admin-bootstrap')
    await registerAdminTools(k)
    for (const name of APPROVAL_REQUIRED_TOOLS) expect(k.registry.get(name), name).toBeDefined()
  })

  it('system modules are website, email, members, memory, brand, messages, drive, contribute, traces, calls, contacts, repos, calendar, recap, assistant, domains, coworkers and company-modules, and boot activates them', async () => {
    // Contacts, GitHub repos, Calendar, Recap, Brand, Website, Drive and Messages are official modules (plan/phase-module-releases.md §10): their manifests say `system`.
    expect([...SYSTEM_MODULE_IDS]).toEqual([
      'email',
      'members',
      'memory',
      'contribute',
      'traces',
      'calls',
      'assistant',
      'domains',
      'coworkers',
      'company-modules',
    ])
    const { kernel: k, activations } = await bootedKernel()
    const system = k.modules
      .list()
      .filter((m) => m.system === true)
      .map((m) => m.id)
    // Hand-written on purpose, not derived from modules/*/release.json: the system (seeded-on) set is a
    // different set — it includes core modules without a release.json (email, members, memory, assistant,
    // company-modules) and leaves out official modules that start off (demo, module-hub, search-console).
    expect([...SYSTEM_MODULE_IDS, ...system].sort()).toEqual(
      [
        'website',
        'email',
        'members',
        'memory',
        'brand',
        'messages',
        'drive',
        'contribute',
        'traces',
        'calls',
        'contacts',
        'repos',
        'calendar',
        // The daily recap (wish b91e73fa): it needs no other module now, so it is seeded on like the others.
        'recap',
        'assistant',
        'domains',
        'coworkers',
        'company-modules',
      ].sort(),
    )
    await ensureSystemModulesActive(k)
    expect(await activations.get('website')).toBe(true)
    expect(await activations.get('email')).toBe(true)
    expect(await activations.get('brand')).toBe(true)
    expect(await k.modules.isToolActive('substrate.status')).toBe(true)
    expect(await k.modules.isToolActive('github.status')).toBe(true)
    expect(await k.modules.isToolActive('owlery.status')).toBe(true)
    // Memory is part of the OS: its tools work and its page never says "Not active".
    expect(await activations.get('memory')).toBe(true)
    expect(await k.modules.isToolActive('memory.capture_thought')).toBe(true)
    // Messages (phase-workspace C1): the team chat is part of the OS.
    expect(await k.modules.isToolActive('messages.read')).toBe(true)
    // Contribute: the agent picks up proposals without an activation step.
    expect(await k.modules.isToolActive('contribute.list')).toBe(true)
    // Calls (plan/video-calls.md): a call rings on any page, no activation step.
    expect(await k.modules.isToolActive('calls.list')).toBe(true)
    // Contacts (plan/contribute-round-3.md W1): the people tracker is part of the OS.
    expect(await k.modules.isToolActive('contacts.list')).toBe(true)
    // Calendar (plan/calendar.md): an official plugin, on from the start.
    expect(await k.modules.isToolActive('calendar.list')).toBe(true)
    // Domains (plan/domains-one-claim.md): a global setting, core.
    expect(await k.modules.isToolActive('domains.list')).toBe(true)
    // Assistant (round 5): an official plugin, on from the start — on an existing company too (no record yet).
    expect(await activations.get('assistant')).toBe(true)
    // Modules (plan/phase-upgrades-u2.md §8): the company's own modules are part of the OS.
    expect(await activations.get('company-modules')).toBe(true)
    // Not a system module: the agent's internal tools keep their own activation.
    expect(await k.modules.isToolActive('repo.merge')).toBe(false)
  })
})

describe('D11: agent deploys go through approval, never around it', () => {
  it('every agent-callable app tool that changes the server is approval-gated', async () => {
    // Website is an official module (plan/phase-module-releases.md §10): gated by its manifest's approvalGated.
    const { kernel: k } = await bootedKernel()
    for (const name of APP_AGENT_GATED_TOOLS) {
      expect(websiteManifest.approvalGated).toContain(name)
      expect(k.registry.isDynamicallyGated(name), name).toBe(true)
    }
  })
})

describe('per-app domains (D-W2): human-only tools, never agent-gated', () => {
  /** The pinned cut of the website module's app tools (plan/phase-website-apps-ux.md). */
  const APP_TOOLS = [
    'website.app_list',
    'website.app_get',
    'website.app_logs',
    'website.app_deploy_status',
    'website.app_diagnose',
    'website.app_suggest_contract',
    'website.app_deploy',
    'website.app_env_set',
    'website.app_env_delete',
    'website.app_env_reveal',
    'website.app_remove',
    'website.app_auto_deploy',
    'website.app_domain_set',
    'website.app_domain_remove',
    'website.app_mail_enable',
    'website.app_mail_disable',
    'website.app_usage',
    // SEO Apply (website 1.1.0): find, read and commit in the app's own repo.
    'website.app_source_find',
    'website.app_source_read',
    'website.app_source_commit',
    'website.app_source_write_check',
  ]

  const agent: ToolContext = {
    principal: { id: 'orchestrator', kind: 'agent', roles: ['admin', 'agent'] },
    requestId: 'd-w2',
  }

  it('both domain tools are registered, owned by the website module', async () => {
    const { kernel: k } = await bootedKernel()
    for (const name of ['website.app_domain_set', 'website.app_domain_remove']) {
      expect(k.registry.get(name), name).toBeDefined()
      expect(k.registry.get(name)!.module, name).toBe('website')
    }
  })

  it('the app tool cut is exactly this (new per-app domain tools included)', async () => {
    const { kernel: k } = await bootedKernel()
    const registered = k.registry
      .list()
      .map((t) => t.name)
      .filter((n) => n.startsWith('website.app_'))
    expect(registered.sort()).toEqual([...APP_TOOLS].sort())
  })

  it('the domain tools are NOT approval-gated: the agent is refused outright (human only, D11)', async () => {
    expect(APPROVAL_REQUIRED_TOOLS.has('website.app_domain_set')).toBe(false)
    expect(APPROVAL_REQUIRED_TOOLS.has('website.app_domain_remove')).toBe(false)
    expect(websiteManifest.approvalGated).not.toContain('website.app_domain_set')
    expect(websiteManifest.approvalGated).not.toContain('website.app_domain_remove')
    const { kernel: k, activations } = await bootedKernel()
    await activations.set('website', true)
    for (const name of ['website.app_domain_set', 'website.app_domain_remove']) {
      await expect(
        k.registry.execute(name, { name: 'shop', host: 'a.example.com' }, agent),
      ).rejects.toMatchObject({ code: 'permission_denied' })
    }
  })

  it('the email switch is human-only too: no approval path, the agent is refused outright', async () => {
    expect(APPROVAL_REQUIRED_TOOLS.has('website.app_mail_enable')).toBe(false)
    expect(APPROVAL_REQUIRED_TOOLS.has('website.app_mail_disable')).toBe(false)
    expect(websiteManifest.approvalGated).not.toContain('website.app_mail_enable')
    expect(websiteManifest.approvalGated).not.toContain('website.app_mail_disable')
    const { kernel: k, activations } = await bootedKernel()
    await activations.set('website', true)
    for (const name of ['website.app_mail_enable', 'website.app_mail_disable']) {
      await expect(k.registry.execute(name, { name: 'shop' }, agent)).rejects.toMatchObject({
        code: 'permission_denied',
      })
    }
  })
})

describe('website.activity read tool (plan/phase-website-apps-ux.md W5)', () => {
  it('is registered, owned by the website module, readable by admin and agent', async () => {
    const { kernel: k } = await bootedKernel()
    const t = k.registry.get('website.activity')
    expect(t).toBeDefined()
    expect(t!.module).toBe('website')
    expect(t!.auditClass).toBe('read')
    expect(t!.permission.roles).toEqual(['admin', 'agent'])
    expect(t!.inputSchema.safeParse({}).success).toBe(true)
    expect(t!.inputSchema.safeParse({ limit: 51 }).success).toBe(false)
    expect(t!.outputSchema).toBeDefined()
  })

  it('is a read: never approval-gated, and not in the app-tool cut', async () => {
    const { kernel: k } = await bootedKernel()
    expect(APPROVAL_REQUIRED_TOOLS.has('website.activity')).toBe(false)
    expect(k.registry.isDynamicallyGated('website.activity')).toBe(false)
    const appCut = k.registry
      .list()
      .map((t) => t.name)
      .filter((n) => n.startsWith('website.app_'))
    expect(appCut).not.toContain('website.activity')
  })
})

describe('D11 stays exactly as strict after the merge', () => {
  const agent: ToolContext = {
    principal: { id: 'orchestrator', kind: 'agent', roles: ['admin', 'agent'] },
    requestId: 'd11',
  }

  it.each([
    'substrate.domain_add',
    'substrate.domain_remove',
    'substrate.app_remove',
    'substrate.secret_set',
  ])(
    '%s through the full kernel pipeline refuses an agent even with the website module active',
    async (name) => {
      const calls: string[] = []
      const client = new EeClient(async (method, path) => {
        calls.push(`${method} ${path}`)
        return { status: 200, data: {} }
      })
      const { kernel: k, activations } = await bootedKernel()
      await activations.set('website', true)
      // Swap in the hosting descriptors with a recording ee client (same descriptors, injected transport).
      const recording = new Map((await substrateTools(client)).map((t) => [t.name, t]))
      const descriptor = k.registry.get(name)!
      expect(descriptor.module).toBe('website')
      const input =
        name === 'substrate.secret_set'
          ? { workload: 'x1', name: 'API_KEY', value: 'v' }
          : { host: 'a.example.com', role: 'app', workload: 'x1', name: 'x1' }
      await expect(recording.get(name)!.handler(agent, input)).rejects.toMatchObject({
        code: 'permission_denied',
      })
      await expect(k.registry.execute(name, input, agent)).rejects.toMatchObject({
        code: 'permission_denied',
      })
      expect(calls).toEqual([])
    },
  )
})
