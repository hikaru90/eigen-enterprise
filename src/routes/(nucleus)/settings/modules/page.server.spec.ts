import type { WiredKernel } from '../../../../../modules/index'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAdminTools } from '$lib/kernel/admin-bootstrap'
import {
  InMemoryApprovalModeStore,
  InMemoryApprovalStore,
  type ApprovalRequest,
  type ApprovalStatus,
} from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import { registerOfficialModulesFromSource } from '$lib/module-host/source'
import { buildKernel, ensureSystemModulesActive } from '../../../../../modules/index'

vi.mock('$env/dynamic/private', () => ({ default: {}, env: {} }))

const { roleMock, holder } = vi.hoisted(() => ({
  roleMock: vi.fn(async (_id: string): Promise<string | null> => 'owner'),
  holder: { kernel: null as unknown },
}))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: roleMock }))
vi.mock('$lib/server/boot', () => ({ appKernel: async () => holder.kernel }))

import { actions, load } from './+page.server'

/** An approval store that can list by status (what kernel.approvals_list needs). */
class ListableApprovals extends InMemoryApprovalStore {
  private readonly all: ApprovalRequest[] = []
  override async create(req: ApprovalRequest) {
    this.all.push(req)
    return super.create(req)
  }
  override async decide(id: string, status: 'approved' | 'denied', decidedBy: string) {
    const decided = await super.decide(id, status, decidedBy)
    this.all.splice(
      this.all.findIndex((r) => r.id === id),
      1,
      decided,
    )
    return decided
  }
  async list(status?: ApprovalStatus) {
    return this.all.filter((r) => status === undefined || r.status === status)
  }
}

/** kernel.module_data_* over a fake: one removed company module with tables, one installed module. */
const stored = {
  removed: [] as string[],
  views: [
    { moduleId: 'x-tracker', schema: 'mod_x_tracker', tables: 2, bytes: 16384, installed: false, bookkeeping: false },
    { moduleId: 'contacts', schema: 'mod_contacts', tables: 1, bytes: 8192, installed: true, bookkeeping: false },
  ],
}
const moduleData = {
  list: async () => stored.views.filter((v) => !stored.removed.includes(v.moduleId)),
  remove: async (id: string) => {
    stored.removed.push(id)
    return { schemaDropped: true, roleDropped: true, migrations: 1 }
  },
}

/** kernel.module_subscriptions over a fake: Contacts listens to two types and its head event fails. */
const subscriptions = {
  canManage: async () => true,
  status: async () => [
    {
      id: 'contacts',
      version: '1.0.0',
      types: ['email.mailbox_deleted', 'members.group_deleted'],
      active: true,
      lastDeliveredAt: null,
      waiting: 4,
      waitingCapped: false,
      oldestWaitingAt: '2026-12-14T10:00:00.000Z',
      failing: { since: '2026-12-14T10:00:01.000Z', attempts: 3, nextAttemptAt: '2026-12-14T10:00:09.000Z', error: 'table locked' },
      dropped: 1,
    },
  ],
}

/** kernel.module_release_* over a fake: Support has a newer release, Brand cannot be asked, Traces is always on. */
const loadedRelease = (id: string, version: string, previousVersion: string | null = null) => ({
  id,
  loaded: { version, mounts: [] },
  recorded: previousVersion === null ? null : { version, previousVersion, installedAt: '2026-12-24T10:00:00.000Z', installedBy: null },
  distribution: version,
  available: [version],
})
const releases = {
  running: [] as ReturnType<typeof loadedRelease>[],
  installed: [] as [string, string, string][],
  canManage: async () => true,
  status: async () => ({ modules: releases.running }),
  available: async (id: string) => {
    if (id === 'brand') throw new Error('could not list the releases of github.com/hikaru90/ee-mod-brand')
    return { id, source: 'github.com/o/r', released: id === 'support' ? ['0.6.1', '0.6.2'] : ['2.0.0'], local: [] }
  },
  install: async (id: string, version: string, by: string) => {
    if (version === '9.9.9') throw new Error('support 9.9.9 is not released at github.com/hikaru90/ee-mod-support')
    releases.installed.push([id, version, by])
    return { id, version, previousVersion: '0.6.1' }
  },
  rollback: async (id: string) => ({ id, version: '0.6.0', previousVersion: '0.6.1' }),
}

let eventSink: InMemoryEventSink
let activations: InMemoryActivationStore
let approvals: ListableApprovals

async function freshKernel(): Promise<WiredKernel> {
  eventSink = new InMemoryEventSink()
  activations = new InMemoryActivationStore()
  approvals = new ListableApprovals()
  const kernel = buildKernel({
    activations,
    eventSink,
    approvalStore: approvals,
    // The company default: an owner's switch-off still passes the approval gate, as their own click.
    approvalMode: new InMemoryApprovalModeStore('ask'),
    vcsCommitter: null,
  })
  stored.removed = []
  await registerAdminTools(kernel, { approvals, moduleData, moduleSubscriptions: subscriptions, moduleReleases: releases })
  await ensureSystemModulesActive(kernel)
  // The official modules (Contacts …), as the loader loads their bundles at boot.
  await registerOfficialModulesFromSource(kernel)
  return kernel
}

const ev = (form: Record<string, string> = {}, user: { id: string } | null = { id: 'u-owner' }) => {
  const body = new FormData()
  for (const [k, v] of Object.entries(form)) body.set(k, v)
  return {
    locals: { user },
    url: new URL('http://x/settings/modules'),
    request: new Request('http://x/settings/modules', { method: 'POST', body }),
  } as never
}

type Plugin = {
  id: string
  name: string
  origin: string
  active: boolean
  description: string | null
  tools: string[]
  requires: { id: string; name: string; active: boolean }[]
  requiredBy: { id: string; name: string; active: boolean }[]
}
type Data = { plugins: Plugin[]; core: { id: string; name: string }[] }

const loaded = async () => (await load(ev() as never)) as unknown as Data
const plugin = (data: Data, id: string) => data.plugins.find((p) => p.id === id)!
const toolRuns = (name: string) =>
  eventSink.events.filter(
    (e) => e.type === 'tool.executed' && (e.payload as { tool?: string }).tool === name,
  )

// The first load of all official modules is cold (about 10 s on a busy machine) and cached after that:
// it gets its own budget, so the tests' own limits stay as they are.
beforeAll(async () => {
  await freshKernel()
}, 60_000)

describe('Settings → Modules (owner and admins)', () => {
  beforeEach(async () => {
    roleMock.mockResolvedValue('owner')
    holder.kernel = await freshKernel()
  })

  it('sends signed-out visitors to sign in', async () => {
    await expect(load(ev({}, null) as never)).rejects.toMatchObject({
      status: 302,
      location: '/login',
    })
  })

  it.each(['member', null])(
    'a %s gets 403 — the page and both switches, changing nothing',
    async (role) => {
      roleMock.mockResolvedValue(role)
      await expect(load(ev() as never)).rejects.toMatchObject({ status: 403 })
      await expect(actions.deactivate!(ev({ module_id: 'email' }))).rejects.toMatchObject({
        status: 403,
      })
      await expect(actions.activate!(ev({ module_id: 'email' }))).rejects.toMatchObject({
        status: 403,
      })
      expect(await activations.get('email')).toBe(true)
    },
  )

  it.each(['owner', 'admin'])(
    'an %s sees every plugin (each sidebar entry and the Assistant), and the core as one line',
    async (role) => {
      roleMock.mockResolvedValue(role)
      const data = await loaded()
      // Hand-written on purpose, not derived from modules/*/release.json: the plugin/core split is a
      // different set (core modules without a release.json are in it; official ones shown in the core line,
      // or not listed like demo, are not plugins).
      expect(data.plugins.map((p) => p.id).sort()).toEqual(
        [
          'assistant',
          'brand',
          // Business ledger: an official module since 2026-12-22, seeded on.
          'business-ledger',
          'calendar',
          'calls',
          'contacts',
          // CRM: an official module since 2026-12-15 (plan/phase-crm.md), registered (off).
          'crm',
          'drive',
          'email',
          'memory',
          'messages',
          // Recap: an official module since 2026-11-30, registered (off) so the owner can switch it on here.
          'recap',
          'repos',
          // Search Console: an official module since 2026-12-09, registered (off).
          'search-console',
          // Support: an official module since 2026-12-14 (website chat, plan/phase-support.md), registered (off).
          'support',
          'website',
        ].sort(),
      )
      expect(data.core.map((c) => c.id).sort()).toEqual([
        'company-modules',
        'contribute',
        'coworkers',
        'domains',
        'kernel',
        'members',
        'orchestrator',
        'traces',
        'web',
      ])
    },
  )

  // The demo seed (SWITCHABLE_INTERNAL_MODULE_IDS) is never in the core line: switched on, it is a plugin
  // with a switch so an admin can switch it off; switched off, it is not on the page.
  it.each(['demo'])('%s is a plugin with a switch only while it is on', async (id) => {
    roleMock.mockResolvedValue('owner')
    let data = await loaded()
    expect(data.core.map((c) => c.id)).not.toContain(id)
    expect(data.plugins.map((p) => p.id)).not.toContain(id)
    await activations.set(id, true)
    data = await loaded()
    expect(data.core.map((c) => c.id)).not.toContain(id)
    expect(plugin(data, id)).toMatchObject({ id, active: true, origin: 'official' })
  })

  it('describes each plugin: official, on or off, its tools, who needs whom', async () => {
    const data = await loaded()
    expect(plugin(data, 'email')).toMatchObject({
      name: 'Email',
      origin: 'official',
      active: true,
      requires: [],
      requiredBy: [],
    })
    expect(plugin(data, 'email').description).toMatch(/email/i)
    expect(plugin(data, 'email').tools).toContain('email.send_mail')
    expect(plugin(data, 'calls').requires).toEqual([
      { id: 'messages', name: 'Messages', active: true },
    ])
    expect(plugin(data, 'messages').requiredBy).toEqual([
      { id: 'calls', name: 'Calls', active: true },
    ])
  })

  it('a plugin that needs a module this server does not run is unavailable (wish ab07738a)', async () => {
    // chat-gateway registers only where it is already on: here it is not.
    holder.kernel.modules.register({
      id: 'needs-gateway',
      name: 'Needs the gateway',
      version: '0.0.1',
      requires: ['chat-gateway'],
      tools: [],
      permissions: { roles: ['admin'] },
    })
    const data = await loaded()
    expect(plugin(data, 'email').unavailable).toBe(false)
    expect(data.plugins.some((p) => p.id === 'chat-gateway')).toBe(false)
    expect(plugin(data, 'needs-gateway')).toMatchObject({ active: false, unavailable: true })
  })

  it('the daily recap needs no other module any more and is on (wish b91e73fa: it could never be switched on)', async () => {
    expect(plugin(await loaded(), 'recap')).toMatchObject({ active: true, requires: [], unavailable: false })
  })

  it('lists the Assistant as an official plugin with its owner-facing line and its one tool; it switches off and on', async () => {
    expect(plugin(await loaded(), 'assistant')).toMatchObject({
      name: 'Your company brain',
      origin: 'official',
      active: true,
      tools: [
        'assistant.conversation_list',
        'assistant.conversation_get',
        'assistant.conversation_search',
        'assistant.conversation_rename',
        'assistant.conversation_compact',
        'assistant.follow_up_schedule',
        'assistant.follow_up_list',
        'assistant.follow_up_cancel',
      ],
      requires: [],
      requiredBy: [],
    })
    expect(plugin(await loaded(), 'assistant').description).toMatch(/company brain/i)
    await actions.deactivate!(ev({ module_id: 'assistant' }))
    expect(await activations.get('assistant')).toBe(false)
    await actions.activate!(ev({ module_id: 'assistant' }))
    expect(await activations.get('assistant')).toBe(true)
  })

  it('switching off goes through the kernel registry: the owner’s click is the approval, audited', async () => {
    await expect(actions.deactivate!(ev({ module_id: 'email' }))).resolves.toEqual({
      action: 'deactivate',
      moduleId: 'email',
      ok: true,
    })
    expect(await activations.get('email')).toBe(false)
    expect(await approvals.list('approved')).toMatchObject([
      { toolName: 'kernel.module_deactivate', principalId: 'u-owner', decidedBy: 'u-owner' },
    ])
    expect(toolRuns('kernel.module_deactivate')).toHaveLength(1)
    expect(plugin(await loaded(), 'email').active).toBe(false)
  })

  it('switching on goes through the kernel registry, audited', async () => {
    await actions.deactivate!(ev({ module_id: 'drive' }))
    await expect(actions.activate!(ev({ module_id: 'drive' }))).resolves.toEqual({
      action: 'activate',
      moduleId: 'drive',
      ok: true,
    })
    expect(await activations.get('drive')).toBe(true)
    expect(toolRuns('kernel.module_activate')).toHaveLength(1)
  })

  it('a plugin another one needs is refused with the kernel’s reason, and stays on', async () => {
    const result = await actions.deactivate!(ev({ module_id: 'messages' }))
    expect(result).toMatchObject({
      status: 409,
      data: {
        action: 'deactivate',
        moduleId: 'messages',
        error: 'Calls needs Messages: switch off Calls first.',
      },
    })
    expect(await activations.get('messages')).toBe(true)
  })

  it('switching on a plugin whose requirement is off is refused with the kernel’s reason', async () => {
    await actions.deactivate!(ev({ module_id: 'calls' }))
    await actions.deactivate!(ev({ module_id: 'messages' }))
    const result = await actions.activate!(ev({ module_id: 'calls' }))
    expect(result).toMatchObject({
      status: 409,
      data: {
        action: 'activate',
        moduleId: 'calls',
        error: 'Calls needs Messages: switch on Messages first.',
      },
    })
    expect(await activations.get('calls')).toBe(false)
  })

  it('the core refuses through the same path, in the kernel’s words', async () => {
    const result = await actions.deactivate!(ev({ module_id: 'members' }))
    expect(result).toMatchObject({
      status: 409,
      data: {
        moduleId: 'members',
        error: 'Members is part of the eigenEnterprise core and cannot be switched off.',
      },
    })
    expect(await activations.get('members')).toBe(true)
  })

  it('shows an unknown module or a missing id as the error it is', async () => {
    expect(await actions.deactivate!(ev({ module_id: 'ghost' }))).toMatchObject({
      status: 404,
      data: {
        moduleId: 'ghost',
        error: 'unknown module: ghost',
        agent: {
          tool: 'kernel.module_deactivate',
          input: { module_id: 'ghost' },
          code: 'unknown_module',
        },
      },
    })
    expect(await actions.activate!(ev({}))).toMatchObject({
      status: 400,
      data: { action: 'activate', moduleId: null, error: 'Choose a module.' },
    })
  })
})

describe('Settings → Modules: data of removed plugins (plan/phase-module-tables.md T3)', () => {
  beforeEach(async () => {
    holder.kernel = await freshKernel()
    roleMock.mockResolvedValue('owner')
  })

  it('lists only removed plugins that still have stored tables', async () => {
    const data = (await load(ev() as never)) as unknown as { removedData: unknown[] }
    expect(data.removedData).toEqual([{ moduleId: 'x-tracker', tables: 2, bytes: 16384, kept: false }])
  })

  it('deletes them through kernel.module_data_delete when confirmed with the id, and says why when not', async () => {
    const refused = (await actions.deleteData(ev({ module_id: 'x-tracker', confirm: 'nope' }))) as {
      status: number
      data: { error: { message: string } }
    }
    expect(refused.status).toBe(400)
    expect(JSON.stringify(refused.data)).toMatch(/confirm with its id/)
    expect(stored.removed).toEqual([])

    const done = await actions.deleteData(ev({ module_id: 'x-tracker', confirm: 'x-tracker' }))
    expect(done).toEqual({ action: 'deleteData', moduleId: 'x-tracker', ok: true })
    expect(stored.removed).toEqual(['x-tracker'])
    expect(((await load(ev() as never)) as unknown as { removedData: unknown[] }).removedData).toEqual([])
  })

  it('a member cannot delete stored data', async () => {
    roleMock.mockResolvedValue('member')
    await expect(actions.deleteData(ev({ module_id: 'x-tracker', confirm: 'x-tracker' }))).rejects.toMatchObject({ status: 403 })
    expect(stored.removed).toEqual([])
  })
})

describe('Settings → Modules: event subscriptions (plan/phase-crm.md C0)', () => {
  beforeEach(async () => {
    holder.kernel = await freshKernel()
    roleMock.mockResolvedValue('owner')
  })

  it('shows a subscribed plugin’s line from kernel.module_subscriptions, and none for the others', async () => {
    const data = (await load(ev() as never)) as unknown as { plugins: { id: string; events: unknown }[] }
    expect(data.plugins.find((p) => p.id === 'contacts')!.events).toEqual({
      types: 2,
      waiting: 4,
      waitingCapped: false,
      failing: { attempts: 3, error: 'table locked' },
      dropped: 1,
    })
    expect(data.plugins.find((p) => p.id === 'calendar')!.events).toBeNull()
  })
})

describe('Settings → Modules: versions of one module', () => {
  beforeEach(async () => {
    roleMock.mockResolvedValue('owner')
    releases.running = [loadedRelease('support', '0.6.1', '0.6.0'), loadedRelease('brand', '1.8.0', '1.9.0'), loadedRelease('traces', '2.0.0')]
    releases.installed = []
    holder.kernel = await freshKernel()
  })

  type WithRelease = { id: string; release: { version: string; back: string | null } | null }

  it('shows the version that runs, and only an older one to go back to', async () => {
    const data = (await loaded()) as unknown as { plugins: WithRelease[]; core: WithRelease[] }
    const of = (rows: WithRelease[], id: string) => rows.find((r) => r.id === id)!.release
    expect(of(data.plugins, 'support')).toEqual({ version: '0.6.1', back: '0.6.0' })
    // Gone back from 1.9.0: that one is an update to look for, not a way back.
    expect(of(data.plugins, 'brand')).toEqual({ version: '1.8.0', back: null })
    expect(of(data.plugins, 'email')).toBeNull()
    expect(of(data.core, 'traces')).toEqual({ version: '2.0.0', back: null })
  })

  it('a server that cannot run added modules says so in its own words; the rest of the page is there', async () => {
    const data = (await loaded()) as unknown as { view: string; store: unknown; own: { ok: boolean; unsupported: boolean; error: string }; plugins: unknown[] }
    expect(data).toMatchObject({ view: 'installed', store: null, own: { ok: false, unsupported: true, error: expect.stringMatching(/EE_STATE_DIR/) } })
    expect(data.plugins.length).toBeGreaterThan(5)
  })

  it('a check names what is newer, and a module it could not ask with its reason', async () => {
    const found = (await actions.checkVersions!(ev())) as { newer: unknown; failed: Record<string, { error: string }> }
    expect(found.newer).toEqual({ support: '0.6.2' })
    expect(Object.keys(found.failed)).toEqual(['brand'])
    expect(found.failed.brand!.error).toMatch(/could not list the releases/)
  })

  it('installs through the kernel registry: the click is the approval, recorded as the person', async () => {
    await expect(actions.install!(ev({ module_id: 'support', version: '0.6.2' }))).resolves.toEqual({
      action: 'install',
      moduleId: 'support',
      ok: true,
      version: '0.6.2',
    })
    expect(releases.installed).toEqual([['support', '0.6.2', 'human:u-owner']])
    expect(await approvals.list('approved')).toMatchObject([
      { toolName: 'kernel.module_release_install', principalId: 'u-owner', decidedBy: 'u-owner' },
    ])
  })

  it('goes back through the kernel registry', async () => {
    await expect(actions.goBack!(ev({ module_id: 'support' }))).resolves.toMatchObject({ ok: true, version: '0.6.0' })
  })

  it('a version that cannot be installed is refused on the module, in its words', async () => {
    const result = await actions.install!(ev({ module_id: 'support', version: '9.9.9' }))
    expect(result).toMatchObject({ data: { action: 'install', moduleId: 'support', error: expect.stringMatching(/9\.9\.9 is not released/) } })
  })

  it('a member can neither check nor install', async () => {
    roleMock.mockResolvedValue('member')
    await expect(actions.checkVersions!(ev())).rejects.toMatchObject({ status: 403 })
    await expect(actions.install!(ev({ module_id: 'support', version: '0.6.2' }))).rejects.toMatchObject({ status: 403 })
    expect(releases.installed).toEqual([])
  })
})
