import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import type { EmbedPayload } from '$lib/module-host/embed'
import {
  ISLAND_HOST_GLOBAL,
  type IslandHostApi,
  type IslandProps,
} from '../../../contracts/official-module'
import ModuleEmbed from './module-embed.svelte'

vi.mock('$lib/module-host/island-public-env', () => ({ publicEnv: {} }))

const nav = vi.hoisted(() => ({
  onInvalidate: async (_dep?: unknown) => {},
  before: [] as ((n: unknown) => void)[],
}))
vi.mock('$app/navigation', () => ({
  goto: vi.fn(async () => {}),
  invalidateAll: vi.fn(() => nav.onInvalidate()),
  invalidate: vi.fn((dep: unknown) => nav.onInvalidate(dep)),
  afterNavigate: vi.fn(),
  onNavigate: vi.fn(),
  beforeNavigate: vi.fn((cb: (n: unknown) => void) => nav.before.push(cb)),
  replaceState: vi.fn(),
  pushState: vi.fn(),
}))
vi.mock('$app/forms', () => ({
  deserialize: (text: string) => JSON.parse(text),
  applyAction: async () => {},
}))

const entries = vi.hoisted(
  () =>
    new Map<
      string,
      { hydrate: (target: HTMLElement, props: unknown, host?: unknown) => unknown }
    >(),
)
vi.mock('$lib/module-host/island-host-api', async (importOriginal) => {
  const real = await importOriginal<typeof import('$lib/module-host/island-host-api')>()
  return {
    ...real,
    importIslandEntry: async (url: string) => {
      const entry = entries.get(url)
      if (!entry) throw new Error(`no test entry ${url}`)
      return entry
    },
  }
})

function fakeEntry(url: string) {
  const update = vi.fn()
  const destroy = vi.fn()
  let host: IslandHostApi | undefined
  const hydrate = vi.fn((target: HTMLElement, _props: IslandProps, h?: IslandHostApi) => {
    host = h
    return { update, destroy }
  })
  entries.set(url, { hydrate })
  return { hydrate, update, destroy, host: () => host! }
}

const card = (n: number, html = `<p>card ${n}</p>`): EmbedPayload => ({
  id: 'hello',
  version: '1.0.0',
  embed: 'hello.card',
  client: '/card.js',
  css: ['/_modules/hello/1.0.0/client/hello.css'],
  html,
  head: '',
  props: {
    data: { n },
    layoutData: [],
    form: null,
    url: 'https://os.test/host',
    params: {},
    status: 200,
  },
})

afterEach(() => {
  entries.clear()
  nav.onInvalidate = async () => {}
  vi.unstubAllGlobals()
})

describe('ModuleEmbed (plan/phase-module-releases.md §11)', () => {
  it("§13: hands the core router's beforeNavigate to the island's host API (an island can cancel)", async () => {
    const a = fakeEntry('/card.js')
    render(ModuleEmbed, { embed: card(1) })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    const off = a.host().beforeNavigate((n) => n.cancel())
    const cancel = vi.fn()
    const navigation = {
      type: 'link',
      from: null,
      to: null,
      willUnload: false,
      complete: Promise.resolve(),
      cancel,
    }
    for (const cb of nav.before) cb(navigation)
    expect(cancel).toHaveBeenCalledTimes(1)
    off()
    const again = { ...navigation, cancel: vi.fn() }
    for (const cb of nav.before) cb(again)
    expect(again.cancel).not.toHaveBeenCalled()
  })

  it('renders nothing for a null embed (module not loaded or switched off)', () => {
    const { container } = render(ModuleEmbed, { embed: null })
    expect(container.querySelector('[data-embed]')).toBeNull()
  })

  it('prints the server html and hydrates with the props and its own host API (never the window one)', async () => {
    const a = fakeEntry('/card.js')
    const { container } = render(ModuleEmbed, { embed: card(1) })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    // The embed's element in the page carries its name; the module's html sits in its own root inside
    // (so Svelte's hydration markers can't end the core's {@html} early), and that root is hydrated.
    const element = container.querySelector('[data-embed="hello.card"]') as HTMLElement
    const target = element.firstElementChild as HTMLElement
    expect(target.innerHTML).toContain('card 1')
    expect(a.hydrate.mock.calls[0][0]).toBe(target)
    expect(a.hydrate.mock.calls[0][1]).toEqual(
      expect.objectContaining({ data: { n: 1 }, form: null }),
    )
    expect(a.host()).toBeTruthy()
    expect((window as unknown as Record<string, unknown>)[ISLAND_HOST_GLOBAL]).toBeUndefined()
    expect(
      document.head.querySelector('link[href="/_modules/hello/1.0.0/client/hello.css"]'),
    ).not.toBeNull()
  })

  it('marks the embed hydrated only once the module took over its html (before that, clicks do nothing)', async () => {
    const markedDuringHydrate: (string | undefined)[] = []
    entries.set('/card.js', {
      hydrate: (target) => {
        markedDuringHydrate.push((target.parentElement as HTMLElement).dataset.hydrated)
        return { update: vi.fn(), destroy: vi.fn() }
      },
    })
    const { container } = render(ModuleEmbed, { embed: card(1) })
    const element = container.querySelector('[data-embed="hello.card"]') as HTMLElement
    await vi.waitFor(() => expect(element.dataset.hydrated).toBe('true'))
    expect(markedDuringHydrate).toEqual([undefined])
  })

  it("invalidateAll refreshes the HOST page first, then updates the embed from the host's new payload", async () => {
    const a = fakeEntry('/card.js')
    const view = render(ModuleEmbed, { embed: card(1) })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    // The host's load runs again and hands the component the new payload through its prop.
    nav.onInvalidate = async () => {
      await view.rerender({ embed: card(2) })
    }
    await a.host().invalidateAll()
    expect(a.update).toHaveBeenCalledWith(expect.objectContaining({ data: { n: 2 }, form: null }))
    expect(a.hydrate).toHaveBeenCalledTimes(1)
  })

  it("invalidate(dep) reruns the host page's loads that depend on it, then updates the embed", async () => {
    const a = fakeEntry('/card.js')
    const view = render(ModuleEmbed, { embed: card(1) })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    const deps: unknown[] = []
    nav.onInvalidate = async (dep) => {
      deps.push(dep)
      await view.rerender({ embed: card(2) })
    }
    await a.host().invalidate('hello:card')
    expect(deps).toEqual(['hello:card'])
    expect(a.update).toHaveBeenCalledWith(expect.objectContaining({ data: { n: 2 }, form: null }))
  })

  it('a form post goes to /_embed/<id>/<name>?/<action>; after the island’s invalidateAll (enhance’s update, after its reset) the embed gets the new data and the result', async () => {
    const a = fakeEntry('/card.js')
    const view = render(ModuleEmbed, { embed: card(1) })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    const fetchMock = vi.fn(
      async (_url: string, _init?: unknown) =>
        new Response(JSON.stringify({ type: 'success', status: 200, data: { greeting: 'Hi' } })),
    )
    vi.stubGlobal('fetch', fetchMock)
    nav.onInvalidate = async () => {
      await view.rerender({ embed: card(5) })
    }
    const form = document.createElement('form')
    form.setAttribute('action', '?/greet')
    form.method = 'POST'
    document.body.append(form)
    await a.host().submit(form, null)
    form.remove()
    // The post alone refreshes nothing: enhance resets the form first, then invalidates.
    expect(a.update).not.toHaveBeenCalled()
    await a.host().invalidateAll()
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe('/_embed/hello/card')
    expect(new URL(fetchMock.mock.calls[0][0]).search).toBe('?/greet')
    expect(a.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { n: 5 }, form: { greeting: 'Hi' } }),
    )
  })

  it("one embed's invalidateAll refreshes EVERY live embed on the page from the host's new data, each once", async () => {
    const a = fakeEntry('/card.js')
    const b = fakeEntry('/other.js')
    const other = (n: number): EmbedPayload => ({
      ...card(n),
      embed: 'hello.other',
      client: '/other.js',
    })
    const viewA = render(ModuleEmbed, { embed: card(1) })
    const viewB = render(ModuleEmbed, { embed: other(1) })
    const gone = fakeEntry('/gone.js')
    const viewGone = render(ModuleEmbed, {
      embed: { ...card(1), embed: 'hello.gone', client: '/gone.js' },
    })
    await vi.waitFor(() => expect(b.hydrate).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(gone.hydrate).toHaveBeenCalledTimes(1))
    await viewGone.rerender({ embed: null })
    nav.onInvalidate = async () => {
      await viewA.rerender({ embed: card(2) })
      await viewB.rerender({ embed: other(3) })
    }
    await a.host().invalidateAll()
    expect(a.update).toHaveBeenCalledTimes(1)
    expect(a.update).toHaveBeenCalledWith(expect.objectContaining({ data: { n: 2 } }))
    expect(b.update).toHaveBeenCalledTimes(1)
    expect(b.update).toHaveBeenCalledWith(expect.objectContaining({ data: { n: 3 } }))
    expect(gone.update).not.toHaveBeenCalled()
    expect(gone.hydrate).toHaveBeenCalledTimes(1)
  })

  it('destroys the island when the host page drops the embed (module switched off)', async () => {
    const a = fakeEntry('/card.js')
    const view = render(ModuleEmbed, { embed: card(1) })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    await view.rerender({ embed: null })
    expect(a.destroy).toHaveBeenCalledTimes(1)
    expect(view.container.querySelector('[data-embed]')).toBeNull()
  })
})
