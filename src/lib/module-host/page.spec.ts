import type { ModuleRoute, OfficialModuleJson } from '../../../contracts/official-module'
import type { RequestEvent, ServerLoadEvent } from '@sveltejs/kit'
import { isHttpError, isRedirect, redirect } from '@sveltejs/kit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearLoadedModules, setLoadedModule } from './mount-table'
import { actions, load } from './page'

const json = (css: string[] = []): OfficialModuleJson => ({
  format: 'eigen.official-module/1',
  id: 'hello',
  version: '1.2.3',
  coreApi: '^1.0.0',
  hostSurface: 'a'.repeat(64),
  commit: 'b'.repeat(40),
  mounts: [{ prefix: '/m/hello', kind: 'page' }],
  css,
  migrations: [],
})
const mount = (routes: ModuleRoute[], css: string[] = []) =>
  setLoadedModule({
    id: 'hello',
    version: '1.2.3',
    json: json(css),
    dir: '/x',
    definition: { manifest: {}, tools: () => [], routes },
  })
const noRender = () => ({ html: '', head: '' })

const loadEvent = (pathname: string, core: Record<string, unknown> = { user: 'u1' }) =>
  ({
    url: new URL(`https://os.test${pathname}`),
    params: { moduleId: 'hello', path: 'ignored' },
    parent: async () => core,
    locals: { user: { id: 'u1' } },
  }) as unknown as ServerLoadEvent

const actionEvent = (pathname: string) =>
  ({
    url: new URL(`https://os.test${pathname}`),
    params: { moduleId: 'hello' },
    locals: {},
  }) as unknown as RequestEvent

const parentOf = (e: Record<string, unknown>) => (e.parent as () => Promise<unknown>)()

beforeEach(() => clearLoadedModules())
afterEach(() => clearLoadedModules())

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p
  } catch (err) {
    if (isHttpError(err)) return err.status
    throw err
  }
  throw new Error('expected an HttpError')
}

describe('page load', () => {
  it('404s a path no loaded module owns, and a module path with no page route', async () => {
    expect(await status(load(loadEvent('/m/hello')))).toBe(404)
    mount([{ pattern: '/m/hello', layoutLoads: [], endpoint: { GET: () => new Response() } }])
    expect(await status(load(loadEvent('/m/hello')))).toBe(404)
  })

  it('chains layout loads and the page load with module params and merged parent data, then renders', async () => {
    const seen: Record<string, unknown>[] = []
    const render = vi.fn(() => ({ html: '<p>hi</p>', head: '<title>Hi</title>' }))
    mount(
      [
        {
          pattern: '/m/hello/[id]',
          layoutLoads: [
            async (e) => {
              seen.push({ params: e.params, parent: await parentOf(e) })
              return { a: 1, shared: 'outer' }
            },
            null,
            async (e) => {
              seen.push({ parent: await parentOf(e) })
              return { b: 2, shared: 'inner' }
            },
          ],
          page: {
            load: async (e) => {
              seen.push({ params: e.params, parent: await parentOf(e) })
              return { c: 3 }
            },
            render,
            client: 'entries/id.js',
          },
        },
      ],
      ['app.css'],
    )
    const { island } = await load(loadEvent('/m/hello/42'))
    expect(seen).toEqual([
      { params: { id: '42' }, parent: { user: 'u1' } },
      { parent: { user: 'u1', a: 1, shared: 'outer' } },
      { params: { id: '42' }, parent: { user: 'u1', a: 1, b: 2, shared: 'inner' } },
    ])
    const props = {
      data: { a: 1, b: 2, c: 3, shared: 'inner' },
      layoutData: [
        { a: 1, shared: 'outer' },
        { a: 1, shared: 'outer' },
        { a: 1, b: 2, shared: 'inner' },
      ],
      form: null,
      url: 'https://os.test/m/hello/42',
      params: { id: '42' },
      status: 200,
      // One client entry per module: the page island names its route so the entry shows that page.
      route: '/m/hello/[id]',
    }
    // The core's layout data reaches the server render (page.data inside the module) …
    expect(render).toHaveBeenCalledWith({ ...props, coreData: { user: 'u1' } })
    // … and never the payload the browser gets.
    expect(island.props).not.toHaveProperty('coreData')
    expect(island).toEqual({
      id: 'hello',
      version: '1.2.3',
      client: '/_modules/hello/1.2.3/client/entries/id.js',
      css: ['/_modules/hello/1.2.3/client/app.css'],
      html: '<p>hi</p>',
      head: '<title>Hi</title>',
      props,
    })
  })

  it('lets a redirect thrown by a module load through unchanged', async () => {
    mount([
      {
        pattern: '/m/hello',
        layoutLoads: [
          () => {
            throw redirect(303, '/login')
          },
        ],
        page: { render: noRender, client: 'a.js' },
      },
    ])
    const err = await load(loadEvent('/m/hello')).catch((e: unknown) => e)
    expect(isRedirect(err) && err.location).toBe('/login')
  })

  it('refuses a load that returns a non-object', async () => {
    mount([
      {
        pattern: '/m/hello',
        layoutLoads: [],
        page: { load: () => 'nope', render: noRender, client: 'a.js' },
      },
    ])
    await expect(load(loadEvent('/m/hello'))).rejects.toThrow(/must return an object/)
  })

  it("registers a module load's depends(...) on the core load, so invalidate(dep) reruns only it", async () => {
    const depends = vi.fn()
    mount([
      {
        pattern: '/m/hello',
        layoutLoads: [(e) => void (e.depends as (...d: string[]) => void)('hello:layout')],
        page: {
          load: (e) => {
            ;(e.depends as (...d: string[]) => void)('app:calls', 'hello:more')
            return {}
          },
          render: noRender,
          client: 'a.js',
        },
      },
    ])
    await load({ ...loadEvent('/m/hello'), depends } as unknown as ServerLoadEvent)
    expect(depends.mock.calls).toEqual([['hello:layout'], ['app:calls', 'hello:more']])
  })
})

describe('page load: shell flags (plan/phase-module-releases.md §13)', () => {
  const page = (data: Record<string, unknown>): ModuleRoute => ({
    pattern: '/m/hello',
    layoutLoads: [],
    page: { load: () => data, render: noRender, client: 'm.js' },
  })

  it('lifts shell.callTab into the core page data, where the nucleus layout reads callTab', async () => {
    mount([page({ shell: { callTab: true }, call: 'c1' })])
    const out = (await load(loadEvent('/m/hello'))) as Record<string, unknown>
    expect(out.callTab).toBe(true)
    expect(Object.keys(out).sort()).toEqual(['callTab', 'island'])
    // The module's data keeps its own keys; `shell` would hide the core's own page.data.shell.
    expect((out.island as { props: { data: unknown } }).props.data).toEqual({ call: 'c1' })
  })

  it('adds nothing for a page without shell flags', async () => {
    mount([page({ x: 1 })])
    const out = (await load(loadEvent('/m/hello'))) as Record<string, unknown>
    expect(Object.keys(out)).toEqual(['island'])
  })

  it('refuses any shell key outside the fixed list (nothing else from module data reaches the shell)', async () => {
    mount([page({ shell: { callTab: true, showWelcome: true } })])
    await expect(load(loadEvent('/m/hello'))).rejects.toThrow(/only callTab/)
    mount([page({ shell: { callTab: 'yes' } })])
    await expect(load(loadEvent('/m/hello'))).rejects.toThrow(/returned shell/)
  })
})

describe('page actions', () => {
  it('dispatches default and named actions with module params', async () => {
    const def = vi.fn(() => ({ ok: 'default' }))
    const save = vi.fn((e: { params: Record<string, string> }) => ({ saved: e.params.id }))
    mount([
      {
        pattern: '/m/hello/[id]',
        layoutLoads: [],
        page: { actions: { default: def, save }, render: noRender, client: 'a.js' },
      },
    ])
    expect(await actions.default!(actionEvent('/m/hello/7'))).toEqual({ ok: 'default' })
    expect(await actions.save!(actionEvent('/m/hello/7'))).toEqual({ saved: '7' })
    expect(def.mock.calls[0]).toMatchObject([{ params: { id: '7' } }])
  })

  it('looks empty to SvelteKit’s default-vs-named check', () => {
    expect(Object.keys(actions)).toEqual([])
    expect(typeof actions.anything).toBe('function')
  })

  it('answers 404 for no route or an unknown action name, 405 for a page without actions', async () => {
    expect(await status(actions.default!(actionEvent('/m/hello')))).toBe(404)
    mount([
      { pattern: '/m/hello', layoutLoads: [], page: { render: noRender, client: 'a.js' } },
      {
        pattern: '/m/hello/x',
        layoutLoads: [],
        page: { actions: { save: () => null }, render: noRender, client: 'a.js' },
      },
    ])
    expect(await status(actions.default!(actionEvent('/m/hello')))).toBe(405)
    expect(await status(actions.other!(actionEvent('/m/hello/x')))).toBe(404)
    expect(await status(actions.toString!(actionEvent('/m/hello/x')))).toBe(404)
  })
})
