import { describe, expect, it, vi } from 'vitest'

const hydrate = vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() }))
vi.mock('./island-host-api', () => ({ importIslandEntry: async () => ({ hydrate }) }))

import { createIslandMount } from './island-mount'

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
