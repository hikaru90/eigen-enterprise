import { describe, expect, it, vi } from 'vitest'

const hydrate = vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() }))
vi.mock('./island-host-api', () => ({ importIslandEntry: async () => ({ hydrate }) }))

import { createIslandMount, syncAllIslands, syncIslandsOnHistory } from './island-mount'

describe('island mount', () => {
  it('does nothing on a sync after destroy (an invalidation that removed its component)', async () => {
    const mount = createIslandMount({
      target: () => ({}) as HTMLElement,
      hydratedOn: () => ({ dataset: {} }) as unknown as HTMLElement,
      current: () => ({
        id: 'm',
        client: '/_modules/m/1.0.0/client/embed-x.js',
        html: '',
        props: { data: {}, form: null } as never,
      }),
    })
    await mount.sync()
    expect(hydrate).toHaveBeenCalledTimes(1)
    mount.destroy()
    await mount.sync()
    expect(hydrate).toHaveBeenCalledTimes(1)
  })

  it('marks the island data-hydrated only while its entry owns the html: cleared on another entry until that one hydrated', async () => {
    const marker = { dataset: {} as Record<string, string> } as unknown as HTMLElement
    const target = { innerHTML: '' } as HTMLElement
    let client = '/_modules/drive/1.0.0/client/drive.js'
    const seenWhileHydrating: (string | undefined)[] = []
    hydrate.mockImplementation(() => {
      seenWhileHydrating.push(marker.dataset.hydrated)
      return { update: vi.fn(), destroy: vi.fn() }
    })
    const mount = createIslandMount({
      target: () => target,
      hydratedOn: () => marker,
      current: () => ({ id: 'm', client, html: '<p>server</p>', props: { data: {}, form: null } as never }),
    })
    expect(marker.dataset.hydrated).toBeUndefined()
    await mount.sync()
    expect(marker.dataset.hydrated).toBe('true')
    // Same entry: an update in place keeps it live.
    await mount.sync()
    expect(marker.dataset.hydrated).toBe('true')
    // Another page of the module: its server html is not live until the new entry hydrated it.
    client = '/_modules/drive/1.0.0/client/drive-folder-p-id.js'
    await mount.sync()
    expect(seenWhileHydrating).toEqual([undefined, undefined])
    expect(marker.dataset.hydrated).toBe('true')
    mount.destroy()
    expect(marker.dataset.hydrated).toBeUndefined()
    hydrate.mockImplementation(() => ({ update: vi.fn(), destroy: vi.fn() }))
  })
})

describe('data-island', () => {
  it('names the module whose html is shown, also after another module took its place (its page rules hang on it)', async () => {
    const marker = { dataset: { island: 'crm' } as Record<string, string> } as unknown as HTMLElement
    let id = 'crm'
    const mount = createIslandMount({
      target: () => ({ innerHTML: '' }) as HTMLElement,
      hydratedOn: () => marker,
      current: () => ({ id, client: `/_modules/${id}/1.0.0/client/page.js`, html: '', props: { data: {}, form: null } as never }),
    })
    await mount.sync()
    expect(marker.dataset.island).toBe('crm')
    id = 'support'
    await mount.sync()
    expect(marker.dataset.island).toBe('support')
  })
})

describe('syncAllIslands (a host-page refresh reaches every live island)', () => {
  it('updates every live mount with its current payload, once each; a destroyed one is skipped', async () => {
    const pageData = { v: 1 }
    const makeMount = () => {
      const update = vi.fn()
      hydrate.mockImplementationOnce(() => ({ update, destroy: vi.fn() }))
      const mount = createIslandMount({
        target: () => ({}) as HTMLElement,
        hydratedOn: () => ({ dataset: {} }) as unknown as HTMLElement,
        current: () => ({
          id: 'm',
          client: '/_modules/m/1.0.0/client/embed-x.js',
          html: '',
          props: { data: { v: pageData.v }, form: null } as never,
        }),
      })
      return { mount, update }
    }
    const a = makeMount()
    const b = makeMount()
    const gone = makeMount()
    await a.mount.sync()
    await b.mount.sync()
    await gone.mount.sync()
    gone.mount.destroy()

    pageData.v = 2
    await syncAllIslands()

    expect(a.update).toHaveBeenCalledTimes(1)
    expect(a.update).toHaveBeenCalledWith({ data: { v: 2 }, form: null })
    expect(b.update).toHaveBeenCalledTimes(1)
    expect(b.update).toHaveBeenCalledWith({ data: { v: 2 }, form: null })
    expect(gone.update).not.toHaveBeenCalled()
    a.mount.destroy()
    b.mount.destroy()
  })
})

describe('syncIslandsOnHistory (Back/Forward reaches every live island)', () => {
  it('updates every live island once per popstate, however many hosts listen; nothing after removal', async () => {
    const update = vi.fn()
    hydrate.mockImplementationOnce(() => ({ update, destroy: vi.fn() }))
    const mount = createIslandMount({
      target: () => ({}) as HTMLElement,
      hydratedOn: () => ({ dataset: {} }) as unknown as HTMLElement,
      current: () => ({
        id: 'm',
        client: '/_modules/m/1.0.0/client/page.js',
        html: '',
        props: { data: {}, form: null } as never,
      }),
    })
    await mount.sync()
    const history = new EventTarget()
    // Two hosts on the page (a module page and an embed) listen; one Back still syncs once.
    const stopA = syncIslandsOnHistory(history)
    const stopB = syncIslandsOnHistory(history)
    history.dispatchEvent(new Event('popstate'))
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update).toHaveBeenCalledWith({ data: {}, form: null })
    stopA()
    history.dispatchEvent(new Event('popstate'))
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    stopB()
    history.dispatchEvent(new Event('popstate'))
    await syncAllIslands()
    expect(update).toHaveBeenCalledTimes(3) // the explicit syncAllIslands, not the popstate
    mount.destroy()
  })
})
