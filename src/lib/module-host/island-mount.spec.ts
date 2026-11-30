import { describe, expect, it, vi } from 'vitest'

const hydrate = vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() }))
vi.mock('./island-host-api', () => ({ importIslandEntry: async () => ({ hydrate }) }))

import { createIslandMount, syncAllIslands, syncIslandsOnHistory } from './island-mount'

describe('island mount', () => {
  it('does nothing on a sync after destroy (an invalidation that removed its component)', async () => {
    const mount = createIslandMount({
      target: () => ({}) as HTMLElement,
      current: () => ({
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
})

describe('syncAllIslands (a host-page refresh reaches every live island)', () => {
  it('updates every live mount with its current payload, once each; a destroyed one is skipped', async () => {
    const pageData = { v: 1 }
    const makeMount = () => {
      const update = vi.fn()
      hydrate.mockImplementationOnce(() => ({ update, destroy: vi.fn() }))
      const mount = createIslandMount({
        target: () => ({}) as HTMLElement,
        current: () => ({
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
      current: () => ({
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
