import { describe, expect, it, vi } from 'vitest'

const { activationsGet } = vi.hoisted(() => ({
  activationsGet: vi.fn(async (_id: string) => true),
}))

vi.mock('$lib/server/boot', () => ({
  appKernel: async () => ({
    modules: {
      get: (id: string) =>
        id === 'memory' ? { id: 'memory', name: 'Memory', description: 'Notes and tasks.' } : null,
    },
    activations: { get: activationsGet },
  }),
}))

const privateEnv = vi.hoisted(() => ({ POSTHOG_API_KEY: '' as string | undefined }))
vi.mock('$lib/server/env/private-env', () => ({ env: privateEnv }))


const { load: layoutLoad } = await import('./+layout.server')

const signedIn = { parent: async () => ({}), locals: { user: { id: 'u1' } } }

describe('/m/memory layout', () => {
  it('redirects signed-out visitors to login', async () => {
    await expect(layoutLoad({ parent: async () => ({}),  locals: { user: null } } as never)).rejects.toMatchObject({
      status: 302,
      location: '/login',
    })
  })

  it('reports the truthful activation state (Memory is a system module: active)', async () => {
    const data = (await layoutLoad(signedIn as never)) as { memory: { active: boolean } }
    expect(activationsGet).toHaveBeenCalledWith('memory')
    expect(data.memory).toEqual({ name: 'Memory', description: 'Notes and tasks.', active: true })
  })

  it('tells the privacy note nothing about product analytics: the server sends PostHog nothing (traces T6)', async () => {
    privateEnv.POSTHOG_API_KEY = 'phc_test'
    const data = (await layoutLoad(signedIn as never)) as Record<string, unknown>
    expect(data).not.toHaveProperty('privacy')
  })

})

describe('/m/memory (the Projects area lands on Tasks, wish b3333130)', () => {
  it('is a pure redirect answered in handle, so the URL has no page load of its own (round 6 X3b)', async () => {
    const { routeRedirectFor } = await import('$lib/server/route-redirects')
    expect(routeRedirectFor(new URL('https://os.test/m/memory'))).toEqual({ status: 307, location: '/m/memory/projects' })
    const files = import.meta.glob('./+page.server.ts')
    expect(Object.keys(files)).toEqual([])
  })
})
