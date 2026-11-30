import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import type { IslandPayload } from '$lib/module-host/page'
import {
  ISLAND_HOST_GLOBAL,
  type IslandHostApi,
  type IslandProps,
} from '../../../contracts/official-module'
import IslandHost from './island-host.svelte'

vi.mock('$lib/module-host/island-public-env', () => ({
  publicEnv: { PUBLIC_ORIGIN: 'https://os.test' },
}))

const entries = vi.hoisted(
  () => new Map<string, { hydrate: (target: HTMLElement, props: unknown) => unknown }>(),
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
  const hydrate = vi.fn((target: HTMLElement, props: IslandProps) => {
    target.dataset.hydratedWith = String(props.data.n)
    return { update, destroy }
  })
  entries.set(url, { hydrate })
  return { hydrate, update, destroy }
}

const island = (client: string, n: number, html = `<p>server ${n}</p>`): IslandPayload => ({
  id: 'hello',
  version: '1.0.0',
  client,
  css: ['/_modules/hello/1.0.0/client/app.css'],
  html,
  head: '',
  props: {
    data: { n },
    layoutData: [],
    form: null,
    url: 'https://os.test/m/hello',
    params: {},
    status: 200,
  },
})

const hostApi = () => (window as unknown as Record<string, IslandHostApi>)[ISLAND_HOST_GLOBAL]!

afterEach(() => entries.clear())

describe('IslandHost', () => {
  it('prints the server html and hydrates the entry with the props and form on mount', async () => {
    const a = fakeEntry('/a.js')
    const { container } = render(IslandHost, { island: island('/a.js', 1), form: { ok: true } })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    const target = container.querySelector('[data-island="hello"]') as HTMLElement
    expect(target.innerHTML).toContain('server 1')
    expect(a.hydrate).toHaveBeenCalledWith(
      target,
      expect.objectContaining({ data: { n: 1 }, form: { ok: true } }),
    )
    expect(hostApi().publicEnv).toEqual({ PUBLIC_ORIGIN: 'https://os.test' })
    expect(
      document.head.querySelector('link[href="/_modules/hello/1.0.0/client/app.css"]'),
    ).not.toBeNull()
  })

  it("keeps the module's hydration markers inside its own root element, never as top-level nodes of the core's {@html} block", async () => {
    const a = fakeEntry('/a.js')
    const html = '<!--[--><p>one</p><!----><p>two</p><!--]-->'
    const { container } = render(IslandHost, { island: island('/a.js', 1, html), form: null })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    const target = container.querySelector('[data-island="hello"]') as HTMLElement
    expect(target.innerHTML).toBe(html)
    expect(a.hydrate).toHaveBeenCalledWith(target, expect.anything())
    // The block's only top-level node is the root element (Svelte's own anchors aside).
    const top = [...target.parentElement!.childNodes].filter(
      (n) => n.nodeType === Node.ELEMENT_NODE,
    )
    expect(top).toEqual([target])
  })

  it('updates the island after the host API invalidates', async () => {
    const a = fakeEntry('/a.js')
    const view = render(IslandHost, { island: island('/a.js', 1), form: null })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    await view.rerender({ island: island('/a.js', 2), form: null })
    await hostApi().invalidateAll()
    expect(a.update).toHaveBeenCalledWith(expect.objectContaining({ data: { n: 2 }, form: null }))
    expect(a.destroy).not.toHaveBeenCalled()
    expect(a.hydrate).toHaveBeenCalledTimes(1)
  })

  it('updates the island on Back/Forward (popstate), so it re-reads the restored page.state', async () => {
    const a = fakeEntry('/a.js')
    const view = render(IslandHost, { island: island('/a.js', 1), form: null })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
    await vi.waitFor(() => expect(a.update).toHaveBeenCalledTimes(1))
    expect(a.update).toHaveBeenCalledWith(expect.objectContaining({ data: { n: 1 } }))
    view.unmount()
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
    expect(a.update).toHaveBeenCalledTimes(1)
  })

  it('destroys the old entry and hydrates the new one on fresh html when the entry changes', async () => {
    const a = fakeEntry('/a.js')
    const b = fakeEntry('/b.js')
    const view = render(IslandHost, { island: island('/a.js', 1), form: null })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    await view.rerender({ island: island('/b.js', 3, '<p>server b</p>'), form: null })
    await hostApi().invalidateAll()
    expect(a.destroy).toHaveBeenCalledTimes(1)
    const target = view.container.querySelector('[data-island="hello"]') as HTMLElement
    expect(b.hydrate).toHaveBeenCalledWith(target, expect.objectContaining({ data: { n: 3 } }))
    expect(target.innerHTML).toContain('server b')
  })

  it('removes the host API and destroys the island on unmount', async () => {
    const a = fakeEntry('/a.js')
    const view = render(IslandHost, { island: island('/a.js', 1), form: null })
    await vi.waitFor(() => expect(a.hydrate).toHaveBeenCalledTimes(1))
    view.unmount()
    expect(a.destroy).toHaveBeenCalledTimes(1)
    expect((window as unknown as Record<string, unknown>)[ISLAND_HOST_GLOBAL]).toBeUndefined()
  })
})
