import { describe, expect, it, vi } from 'vitest'

vi.mock('$app/forms', () => ({ applyAction: vi.fn(), deserialize: vi.fn() }))
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn(), invalidateAll: vi.fn() }))
vi.mock('./island-public-env', () => ({ publicEnv: {} }))

import { createIslandHostApi, embedActionUrl } from './island-host-api'

const noop = async () => {}
const nav = {
  beforeNavigate: () => () => {},
  afterNavigate: () => () => {},
  onNavigate: () => () => {},
}
const noShallow = { replaceState: () => {}, pushState: () => {}, pageState: () => ({}) }
const noService = (): never => {
  throw new Error('no service')
}

describe('island host API: coreData', () => {
  it("returns the core's current page.data without the island payload, read on every call", () => {
    let data: Record<string, unknown> = { shell: { user: 'u1' }, island: { id: 'contacts' } }
    const api = createIslandHostApi({
      goto: noop,
      invalidate: noop,
      invalidateAll: noop,
      applyAction: noop,
      deserialize: () => ({ type: 'success', status: 200 }),
      publicEnv: {},
      pageData: () => data,
      fetch,
      sync: noop,
      navigation: nav,
      service: noService,
      shallow: noShallow,
    })
    expect(api.coreData()).toEqual({ shell: { user: 'u1' } })
    data = { shell: { user: 'u2' }, island: { id: 'contacts' }, other: 1 }
    expect(api.coreData()).toEqual({ shell: { user: 'u2' }, other: 1 })
  })
})

describe('island host API: embed form posts (plan/phase-module-releases.md §11)', () => {
  it('embedActionUrl sends a post to the host page itself to the embed route, anything else as written', () => {
    const host = 'https://os.test/settings/company?tab=1'
    expect(
      embedActionUrl('https://os.test/settings/company?/greet', host, '/_embed/hello/card'),
    ).toBe('https://os.test/_embed/hello/card?/greet')
    expect(embedActionUrl('?/greet', host, '/_embed/hello/card')).toBe(
      'https://os.test/_embed/hello/card?/greet',
    )
    expect(embedActionUrl('/api/x', host, '/_embed/hello/card')).toBe('https://os.test/api/x')
    expect(
      embedActionUrl('https://other.test/settings/company?/greet', host, '/_embed/hello/card'),
    ).toBe('https://other.test/settings/company?/greet')
  })
})

describe('island host API: submit', () => {
  it("posts and applies the result to the core, but leaves invalidation to the island's enhance (after its form reset)", async () => {
    const calls: string[] = []
    const api = createIslandHostApi({
      goto: noop,
      invalidate: noop,
      invalidateAll: async () => void calls.push('invalidateAll'),
      applyAction: async () => void calls.push('applyAction'),
      deserialize: () => ({ type: 'success', status: 200, data: { ok: true } }),
      publicEnv: {},
      pageData: () => ({}),
      fetch: async () => new Response('{}'),
      sync: async () => void calls.push('sync'),
      navigation: nav,
      service: noService,
      shallow: noShallow,
    })
    vi.stubGlobal('FormData', class {})
    const form = { action: 'https://os.test/drive/github?/setRepo' } as HTMLFormElement
    expect(await api.submit(form, null)).toEqual({
      type: 'success',
      status: 200,
      data: { ok: true },
    })
    expect(calls).toEqual(['applyAction'])
    await api.invalidateAll()
    expect(calls).toEqual(['applyAction', 'invalidateAll', 'sync'])
    vi.unstubAllGlobals()
  })
})

describe('island host API: submit with the FormData enhance captured', () => {
  it('posts that FormData as is, not the form element read again at post time', async () => {
    const sent: unknown[] = []
    const api = createIslandHostApi({
      goto: noop,
      invalidate: noop,
      invalidateAll: noop,
      applyAction: noop,
      deserialize: () => ({ type: 'success', status: 200 }),
      publicEnv: {},
      pageData: () => ({}),
      fetch: async (_url, init) => {
        sent.push(init?.body)
        return new Response('{}')
      },
      sync: noop,
      navigation: nav,
      service: noService,
      shallow: noShallow,
    })
    const captured = { captured: true } as unknown as FormData
    vi.stubGlobal('FormData', class {})
    const form = { action: 'https://os.test/m/search-console/keywords?/decide' } as HTMLFormElement
    await api.submit(form, null, captured)
    expect(sent).toEqual([captured])
    vi.unstubAllGlobals()
  })
})

describe('island host API: invalidate(dep)', () => {
  it("invalidates the core's loads that depend on it, then every island re-reads its props", async () => {
    const calls: unknown[] = []
    const api = createIslandHostApi({
      goto: noop,
      invalidate: async (dep) => void calls.push(['invalidate', dep]),
      invalidateAll: async () => void calls.push('invalidateAll'),
      applyAction: noop,
      deserialize: () => ({ type: 'success', status: 200 }),
      publicEnv: {},
      pageData: () => ({}),
      fetch,
      sync: async () => void calls.push('sync'),
      navigation: nav,
      service: noService,
      shallow: noShallow,
    })
    await api.invalidate('app:calls')
    expect(calls).toEqual([['invalidate', 'app:calls'], 'sync'])
  })
})

describe('island host API: navigation and client services (§13)', () => {
  it('hands navigation registrations and service lookups to the core', () => {
    const off = vi.fn()
    const navigation = {
      beforeNavigate: vi.fn(() => off),
      afterNavigate: vi.fn(() => off),
      onNavigate: vi.fn(() => off),
    }
    const service = { get: () => 1, subscribe: () => () => {} }
    const api = createIslandHostApi({
      goto: noop,
      invalidate: noop,
      invalidateAll: noop,
      applyAction: noop,
      deserialize: () => ({ type: 'success', status: 200 }),
      publicEnv: {},
      pageData: () => ({}),
      fetch,
      sync: noop,
      navigation,
      service: (name) => {
        if (name !== 'presence.focus') throw new Error('service_unavailable')
        return service
      },
      shallow: noShallow,
    })
    const cb = () => {}
    expect(api.beforeNavigate(cb)).toBe(off)
    expect(api.afterNavigate(cb)).toBe(off)
    expect(api.onNavigate(cb)).toBe(off)
    expect(navigation.beforeNavigate).toHaveBeenCalledWith(cb)
    expect(api.service('presence.focus')).toBe(service)
    expect(() => api.service('nope')).toThrow('service_unavailable')
  })
})

describe('island host API: shallow routing (§13)', () => {
  it("replaceState/pushState go to the core's own, and pageState reads the core's page.state", () => {
    const calls: unknown[] = []
    let state: Record<string, unknown> = {}
    const api = createIslandHostApi({
      goto: noop,
      invalidate: noop,
      invalidateAll: noop,
      applyAction: noop,
      deserialize: () => ({ type: 'success', status: 200 }),
      publicEnv: {},
      pageData: () => ({}),
      fetch,
      sync: noop,
      navigation: nav,
      service: noService,
      shallow: {
        replaceState: (url, s) => {
          calls.push(['replace', url, s])
          state = s
        },
        pushState: (url, s) => {
          calls.push(['push', url, s])
          state = s
        },
        pageState: () => state,
      },
    })
    api.replaceState('/messages?c=1', { c: '1' })
    expect(api.pageState()).toEqual({ c: '1' })
    api.pushState('/messages?c=2', { c: '2' })
    expect(calls).toEqual([
      ['replace', '/messages?c=1', { c: '1' }],
      ['push', '/messages?c=2', { c: '2' }],
    ])
    expect(api.pageState()).toEqual({ c: '2' })
  })
})
