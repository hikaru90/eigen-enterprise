import type { ModuleEmbedEntry, OfficialModuleJson } from '../../../contracts/official-module'
import type { RequestEvent, ServerLoadEvent } from '@sveltejs/kit'
import { isHttpError } from '@sveltejs/kit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import { embedActions, loadEmbed } from './embed'
import { clearLoadedModules, setLoadedModule } from './mount-table'
import { bindPortActivations, clearPorts } from './ports'

const json: OfficialModuleJson = {
  format: 'eigen.official-module/1',
  id: 'hello',
  version: '1.2.3',
  coreApi: '^1.0.0',
  hostSurface: 'a'.repeat(64),
  commit: 'b'.repeat(40),
  mounts: [{ prefix: '/m/hello', kind: 'page' }],
  css: ['hello.css'],
  migrations: [],
  embeds: ['card'],
}
const mount = (embeds: ModuleEmbedEntry[]) =>
  setLoadedModule({
    id: 'hello',
    version: '1.2.3',
    json,
    dir: '/x',
    definition: { manifest: {}, tools: () => [], routes: [], embeds },
  })

let activations: InMemoryActivationStore
beforeEach(async () => {
  clearLoadedModules()
  activations = new InMemoryActivationStore()
  await activations.set('hello', true)
  bindPortActivations(activations)
})
afterEach(() => {
  clearLoadedModules()
  clearPorts()
})

const hostEvent = (core: Record<string, unknown> = { shell: { user: 'u1' } }) =>
  ({
    url: new URL('https://os.test/settings/company'),
    params: { tab: 'company' },
    parent: async () => core,
    locals: {},
  }) as unknown as ServerLoadEvent

const postEvent = (id: string, name: string) =>
  ({
    url: new URL(`https://os.test/_embed/${id}/${name}?/greet`),
    params: { id, name },
    locals: {},
  }) as unknown as RequestEvent

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p
  } catch (err) {
    if (isHttpError(err)) return err.status
    throw err
  }
  throw new Error('expected an HttpError')
}

describe('loadEmbed (plan/phase-module-releases.md §11)', () => {
  it("runs the embed's load with the host page's event and renders it with the host's layout data", async () => {
    const seen: unknown[] = []
    const render = vi.fn(() => ({ html: '<p>card</p>', head: '' }))
    mount([
      {
        name: 'card',
        load: async (e) => {
          seen.push({
            url: (e.url as URL).pathname,
            params: e.params,
            parent: await (e.parent as () => Promise<unknown>)(),
          })
          return { n: 1 }
        },
        render,
        client: 'embed-card.js',
      },
    ])
    const payload = await loadEmbed(hostEvent(), 'hello.card')
    expect(seen).toEqual([
      { url: '/settings/company', params: { tab: 'company' }, parent: { shell: { user: 'u1' } } },
    ])
    expect(payload).toEqual({
      id: 'hello',
      version: '1.2.3',
      embed: 'hello.card',
      client: '/_modules/hello/1.2.3/client/embed-card.js',
      css: ['/_modules/hello/1.2.3/client/hello.css'],
      html: '<p>card</p>',
      head: '',
      props: {
        data: { n: 1 },
        layoutData: [],
        form: null,
        url: 'https://os.test/settings/company',
        params: { tab: 'company' },
        status: 200,
      },
    })
    expect(render).toHaveBeenCalledWith(
      expect.objectContaining({ coreData: { shell: { user: 'u1' } } }),
    )
  })

  it("registers the embed load's depends(...) on the host page's load, so invalidate(dep) reruns the host load and the embed gets new data", async () => {
    const depends = vi.fn()
    mount([
      {
        name: 'card',
        load: async (e) => {
          ;(e.depends as (...deps: string[]) => void)('app:card', 'hello:more')
          return {}
        },
        render: () => ({ html: '', head: '' }),
        client: 'embed-card.js',
      },
    ])
    await loadEmbed({ ...hostEvent(), depends } as unknown as ServerLoadEvent, 'hello.card')
    expect(depends.mock.calls).toEqual([['app:card', 'hello:more']])
  })

  it('is null when the module is not loaded or is switched off', async () => {
    expect(await loadEmbed(hostEvent(), 'hello.card')).toBeNull()
    mount([{ name: 'card', render: () => ({ html: '', head: '' }), client: 'embed-card.js' }])
    await activations.set('hello', false)
    expect(await loadEmbed(hostEvent(), 'hello.card')).toBeNull()
  })

  it('fails loud on a malformed name or an embed the loaded module does not have', async () => {
    await expect(loadEmbed(hostEvent(), 'card')).rejects.toThrow(/<module id>.<name>/)
    mount([])
    await expect(loadEmbed(hostEvent(), 'hello.card')).rejects.toThrow(
      /module hello 1.2.3 has no embed "card"/,
    )
  })
})

describe('embed actions (/_embed/[id]/[name])', () => {
  it("dispatches to the embed's action of that name, with empty params", async () => {
    const greet = vi.fn(async (e: { params: unknown }) => ({ ok: true, params: e.params }))
    mount([
      { name: 'card', actions: { greet }, render: () => ({ html: '', head: '' }), client: 'c.js' },
    ])
    expect(await embedActions.greet(postEvent('hello', 'card'))).toEqual({ ok: true, params: {} })
  })

  it('404s an unknown module, embed or action and a switched-off module; 405s an embed with no actions', async () => {
    expect(await status(embedActions.greet(postEvent('hello', 'card')))).toBe(404)
    mount([
      {
        name: 'card',
        actions: { greet: async () => ({}) },
        render: () => ({ html: '', head: '' }),
        client: 'c.js',
      },
    ])
    expect(await status(embedActions.greet(postEvent('hello', 'other')))).toBe(404)
    expect(await status(embedActions.nope(postEvent('hello', 'card')))).toBe(404)
    await activations.set('hello', false)
    expect(await status(embedActions.greet(postEvent('hello', 'card')))).toBe(404)
    await activations.set('hello', true)
    mount([{ name: 'card', render: () => ({ html: '', head: '' }), client: 'c.js' }])
    expect(await status(embedActions.greet(postEvent('hello', 'card')))).toBe(405)
  })
})
