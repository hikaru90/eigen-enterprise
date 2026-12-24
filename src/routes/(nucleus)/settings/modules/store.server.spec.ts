import type { StoreDetail, StoreListing } from '../../../../lib/core-modules/company-modules/store-types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BUNDLE_LIMITS } from '../../../../../contracts/module-bundle'
import { KernelError } from '$lib/kernel/errors'

/**
 * The page's server half against fakes of the modules.* tools, typed with their contract (store-types.ts):
 * what each click runs, with what, and what a refusal looks like. Every one checks the person first.
 */
const { roleMock, ran, tools } = vi.hoisted(() => ({
  roleMock: vi.fn(async (_id: string): Promise<string | null> => 'admin'),
  ran: [] as { tool: string; input: unknown; click: boolean }[],
  tools: {} as Record<string, (input: never) => unknown>,
}))
const execute = vi.hoisted(() => (click: boolean) => async (tool: string, input: unknown) => {
  ran.push({ tool, input, click })
  const fake = tools[tool]
  if (!fake) throw new Error(`no fake for ${tool}`)
  return fake(input as never)
})
vi.mock('$env/dynamic/private', () => ({ default: {}, env: {} }))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: roleMock }))
vi.mock('$lib/server/boot', () => ({
  appKernel: async () => ({ registry: { execute: execute(false) }, modules: { list: () => [{ id: 'x-tracker' }, { id: 'email' }] } }),
}))
vi.mock('$lib/server/website/owner-run', () => ({
  ownerRun: (_user: unknown, tool: string, input: unknown) => execute(true)(tool, input),
}))

import { actions, load } from './+page.server'
import { load as oldPage } from './company/+page.server'
import { MODULE_FILE_MAX_BYTES, moduleFileProblem } from './module-file'
import type { PluginsData } from './+page.server'

const COMMIT = 'a'.repeat(40)
const entry = {
  id: 'tracker',
  name: 'Tracker',
  description: 'Tracks parcels.',
  publisher: 'Acme',
  version: '1.2.0',
  updatedAt: '2026-12-20T10:00:00.000Z',
  installs: 3,
  mine: false,
  installedVersion: '1.1.0',
  action: 'update' as const,
}
const listing: StoreListing = { modules: [entry], submissions: [] }
const detail: StoreDetail = {
  entry,
  grants: [{ kind: 'network', value: 'api.dhl.com:443', added: true }],
  provides: [{ name: 'find', summary: 'Finds a parcel.' }],
  problem: null,
}
const own = {
  id: 'tracker',
  kernelModuleId: 'x-tracker',
  name: 'Tracker',
  version: '1.1.0',
  state: 'running',
  sentence: null,
  owner: 'u1',
  commit: COMMIT,
  pendingDeploy: null,
  network: ['api.dhl.com:443'],
}

const ev = (form: Record<string, string | File> = {}, search = '') => {
  const body = new FormData()
  for (const [k, v] of Object.entries(form)) body.set(k, v)
  return {
    locals: { user: { id: 'u1' } },
    url: new URL(`http://x/settings/modules${search}`),
    parent: async () => ({}),
    request: new Request('http://x/settings/modules', { method: 'POST', body }),
  } as never
}
const open = async (search = '') => (await load(ev({}, search))) as PluginsData
const clicks = () => ran.filter((r) => r.click).map(({ tool, input }) => ({ tool, input }))

beforeEach(() => {
  roleMock.mockResolvedValue('admin')
  ran.length = 0
  for (const name of Object.keys(tools)) delete tools[name]
  Object.assign(tools, {
    'kernel.module_list': () => [],
    'kernel.module_data_list': () => ({ modules: [] }),
    'kernel.module_subscriptions': () => ({ modules: [] }),
    'kernel.module_release_status': () => ({ modules: [] }),
    'modules.list': () => ({ modules: [own], sharing: null }),
    'modules.get': () => ({ lastCommit: COMMIT, manifest: { permissions: { secrets: ['DHL_KEY'] } } }),
    'modules.network': () => ({
      reachable: ['api.dhl.com:443'],
      refused: [{ at: '2026-12-24T10:00:00.000Z', host: 'evil.test', port: 443, outcome: 'refused', reason: 'not approved' }],
    }),
    'modules.store_list': () => listing,
    'modules.store_get': () => detail,
  } satisfies typeof tools)
})

describe('Settings → Modules: what the two views read', () => {
  it('Installed never asks the store; it shows each added module with its keys and what it reached', async () => {
    const data = await open()
    expect(data).toMatchObject({ view: 'installed', store: null, isOwner: false })
    expect(data.own).toMatchObject({
      ok: true,
      sharing: null,
      modules: [{ id: 'tracker', secrets: ['DHL_KEY'], reached: { hosts: ['api.dhl.com:443'], refused: [{ host: 'evil.test', reason: 'not approved' }] } }],
    })
    expect(ran.map((r) => r.tool)).not.toContain('modules.store_list')
  })

  it('?view=store opens the store, and knows the owner', async () => {
    roleMock.mockResolvedValue('owner')
    const data = await open('?view=store')
    expect(data).toMatchObject({ view: 'store', isOwner: true })
    expect(await data.store).toEqual({ ok: true, ...listing })
  })

  it('a store out of reach is an answer in its own words, not a failed page', async () => {
    tools['modules.store_list'] = () => {
      throw new KernelError('hub_unavailable', 'The module hub cannot be reached right now.')
    }
    const data = await open('?view=store')
    expect(await data.store).toMatchObject({ ok: false, error: 'The module hub cannot be reached right now.', agent: { code: 'hub_unavailable' } })
    expect(data.own.ok).toBe(true)
  })

  it('what a module reached may be unreadable: the module is still listed', async () => {
    tools['modules.network'] = () => {
      throw new KernelError('not_configured', 'ee is not answering')
    }
    expect((await open()).own).toMatchObject({ ok: true, modules: [{ reached: { error: 'ee is not answering' } }] })
  })

  it('the old address of the company modules lands here', async () => {
    await expect(oldPage(ev())).rejects.toMatchObject({ status: 308, location: '/settings/modules' })
  })
})

describe('Settings → Modules: what each click runs', () => {
  it('a member can do none of it, and nothing runs', async () => {
    roleMock.mockResolvedValue('member')
    const fields = { id: 'tracker', version: '1.2.0', commit: COMMIT, name: 'DHL_KEY', secret: 'x', publisher: 'Acme' }
    for (const name of ['acceptSharing', 'deploy', 'remove', 'secretSet', 'importFile', 'storeAdd', 'storeDetail', 'storeInstall', 'storeWithdraw']) {
      await expect(actions[name]!(ev(fields)), name).rejects.toMatchObject({ status: 403 })
    }
    expect(ran).toEqual([])
  })

  it('reads what a module may do, then installs exactly the version that was shown', async () => {
    expect(await actions.storeDetail!(ev({ id: 'tracker' }))).toMatchObject({ ok: true, result: detail })
    tools['modules.store_install'] = () => ({ id: 'tracker', version: '1.2.0', state: 'deploying', sentence: null })
    expect(await actions.storeInstall!(ev({ id: 'tracker', version: '1.2.0' }))).toMatchObject({ ok: true, moduleId: 'x-tracker' })
    expect(clicks().at(-1)).toEqual({ tool: 'modules.store_install', input: { id: 'tracker', version: '1.2.0' } })
  })

  it('without a version nothing is installed: the page never got to show what it may do', async () => {
    expect(await actions.storeInstall!(ev({ id: 'tracker' }))).toMatchObject({ status: 400 })
    expect(clicks()).toEqual([])
  })

  it('sends a module as it was last committed, under the typed publisher name', async () => {
    tools['modules.store_add'] = () => ({ submission: {} })
    await actions.storeAdd!(ev({ id: 'tracker', publisher: '  Acme ' }))
    expect(clicks()).toEqual([{ tool: 'modules.store_add', input: { id: 'tracker', commit: COMMIT, publisher: 'Acme' } }])
  })

  it('without a publisher name, or without saved code, nothing is sent and it says why', async () => {
    expect(await actions.storeAdd!(ev({ id: 'tracker', publisher: ' ' }))).toMatchObject({ status: 400, data: { error: 'Enter the publisher name to show in the store.' } })
    tools['modules.get'] = () => ({ lastCommit: null, manifest: null })
    expect(await actions.storeAdd!(ev({ id: 'tracker', publisher: 'Acme' }))).toMatchObject({ data: { error: 'This module has no saved code on this server yet.' } })
    expect(clicks()).toEqual([])
  })

  it('a dropped file goes to the server as it is; one over the limit does not', async () => {
    tools['modules.import'] = () => ({ id: 'tracker', name: 'Tracker', description: 'd', version: '1.0.0', commit: COMMIT })
    expect(await actions.importFile!(ev({ file: new File(['zip!'], 'tracker.zip') }))).toMatchObject({ ok: true, moduleId: 'x-tracker', result: { version: '1.0.0' } })
    expect(clicks()).toEqual([{ tool: 'modules.import', input: { archive_b64: Buffer.from('zip!').toString('base64'), filename: 'tracker.zip' } }])
    ran.length = 0
    expect(await actions.importFile!(ev({ file: new File([new Uint8Array(MODULE_FILE_MAX_BYTES + 1)], 'big.zip') }))).toMatchObject({ status: 413 })
    expect(await actions.importFile!(ev({ file: new File([], 'empty.zip') }))).toMatchObject({ status: 400 })
    expect(ran).toEqual([])
  })

  it('a refused key is never repeated in the error', async () => {
    tools['modules.secret_set'] = () => {
      throw new KernelError('invalid_input', 'Tracker asks for no key of that name')
    }
    const refused = await actions.secretSet!(ev({ id: 'tracker', name: 'DHL_KEY', secret: 'hunter2' }))
    expect(clicks()).toEqual([{ tool: 'modules.secret_set', input: { id: 'tracker', name: 'DHL_KEY', secret: 'hunter2' } }])
    expect(refused).toMatchObject({ data: { moduleId: 'x-tracker', error: 'Tracker asks for no key of that name' } })
    expect(JSON.stringify(refused)).not.toContain('hunter2')
  })

  it.each([
    ['acceptSharing', 'modules.accept_sharing', {}],
    ['deploy', 'modules.deploy', { id: 'tracker', commit: COMMIT }],
    ['remove', 'modules.remove', { id: 'tracker' }],
    ['storeWithdraw', 'modules.store_withdraw', { id: 'tracker' }],
  ])('%s runs %s as the person’s click', async (action, tool, input) => {
    tools[tool] = () => ({})
    expect(await actions[action]!(ev(input as Record<string, string>))).toMatchObject({ action, ok: true })
    expect(clicks()).toEqual([{ tool, input }])
  })

  it('a check also finds what is newer in the store; a store out of reach is named, the rest answers', async () => {
    expect(await actions.checkVersions!(ev())).toMatchObject({ newer: { 'x-tracker': '1.2.0' }, storeFailed: null })
    tools['modules.store_list'] = () => {
      throw new KernelError('hub_unavailable', 'The module hub cannot be reached right now.')
    }
    expect(await actions.checkVersions!(ev())).toMatchObject({ newer: {}, storeFailed: { error: 'The module hub cannot be reached right now.' } })
  })
})

describe('a module file, checked before it is sent', () => {
  it('has the size limit of a packed module', () => {
    expect(MODULE_FILE_MAX_BYTES).toBe(BUNDLE_LIMITS.packedBytes)
  })

  it('is a .zip, .tar.gz or .tgz with something in it, up to the limit', () => {
    expect(moduleFileProblem({ name: 'Tracker.ZIP', size: 1 })).toBeNull()
    expect(moduleFileProblem({ name: 'a.tar.gz', size: MODULE_FILE_MAX_BYTES })).toBeNull()
    expect(moduleFileProblem({ name: 'a.tar', size: 1 })).toBe('ending')
    expect(moduleFileProblem({ name: 'a.tgz', size: 0 })).toBe('empty')
    expect(moduleFileProblem({ name: 'a.zip', size: MODULE_FILE_MAX_BYTES + 1 })).toBe('size')
  })
})
