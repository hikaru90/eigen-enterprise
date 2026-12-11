import { describe, expect, it, vi } from 'vitest'

/**
 * The Drive layout runs before every Drive page (the module page host awaits it as the parent),
 * so each read it awaits one after another delays the first paint of Drive (wish bb02dfb3:
 * "Drive appears only after 10 seconds"). Every read below is held until the test releases a
 * "round trip"; the spec counts the round trips the layout needs and pins that the reads that
 * don't depend on each other go out together.
 */

const { io } = vi.hoisted(() => {
  /** A controllable clock of round trips: every read started waits for the next `step()`. */
  const pending: Array<() => void> = []
  const startedIn = new Map<string, number>()
  let round = 1
  return {
    io: {
      startedIn,
      reset() {
        pending.length = 0
        startedIn.clear()
        round = 1
      },
      read<T>(name: string, value: T): Promise<T> {
        startedIn.set(name, round)
        return new Promise<T>((resolve) => pending.push(() => resolve(value)))
      },
      /** Answer every read in flight: one round trip. */
      step(): boolean {
        if (pending.length === 0) return false
        round++
        for (const answer of pending.splice(0)) answer()
        return true
      },
      get rounds() {
        return round - 1
      },
    },
  }
})

const state = vi.hoisted(() => ({ active: true, reposActive: true }))

vi.mock('$lib/server/boot', () => ({
  appKernel: async () => ({
    modules: { get: (id: string) => (id === 'drive' ? { id: 'drive', name: 'Drive' } : id === 'repos' ? { id: 'repos' } : undefined) },
    activations: { get: (id: string) => io.read(`activation:${id}`, id === 'repos' ? state.reposActive : state.active) },
  }),
}))
vi.mock('$lib/server/auth/require-capability', () => ({
  userCapabilities: () => io.read('capabilities', { 'repos.manage': true }),
}))
vi.mock('$lib/module-host/ports', () => ({
  getPort: async (name: string) => {
    if (name !== 'repos.connected') throw new Error(`unexpected port ${name}`)
    return { enabledCount: () => io.read('repo-count', 2) }
  },
}))
vi.mock('$lib/server/drive-files/port', () => ({
  driveFiles: async () => ({
    storageBytes: () => io.read('storage', 2048),
    sourceRoots: () => io.read('source-roots', [{ source: 'github', folderId: 'g', name: 'GitHub', href: '/drive/folder/g' }]),
    pathRoot: () => io.read('path-root', { href: '/drive' }),
    errorCode: () => null,
  }),
}))

const { load } = await import('./+layout.server')

/** Runs the layout to its end, answering one round of reads at a time. */
async function run(pathname: string) {
  io.reset()
  let done = false
  const result = (
    load({ parent: async () => ({}), 
      locals: { user: { id: 'u1' } },
      url: new URL(`http://x${pathname}`),
      depends: () => {},
    } as never) as Promise<Record<string, unknown>>
  ).finally(() => {
    done = true
  })
  for (let guard = 0; !done && guard < 50; guard++) {
    await new Promise((r) => setTimeout(r, 0))
    io.step()
  }
  return { data: await result, rounds: io.rounds }
}

describe('/drive layout load: reads that do not depend on each other go out together', () => {
  it('a folder page: activation and capabilities first, then storage, source roots and the path root at once (≤ 2 round trips)', async () => {
    const { data, rounds } = await run('/drive/folder/abc')
    expect(data).toMatchObject({
      github: { connectedRepos: 2 },
      drive: { name: 'Drive', active: true, storageUsed: '2.0 KB' },
      rootHref: '/drive',
    })
    expect(rounds).toBeLessThanOrEqual(2)
    const s = io.startedIn
    expect(s.get('activation:drive')).toBe(1)
    expect(s.get('capabilities')).toBe(1)
    expect(s.get('storage')).toBe(s.get('source-roots'))
    expect(s.get('storage')).toBe(s.get('path-root'))
    expect(s.get('repo-count')).toBeLessThanOrEqual(2)
  })

  it('switched off: no Drive reads at all, still the GitHub count', async () => {
    state.active = false
    try {
      const { data } = await run('/drive')
      expect(data).toMatchObject({ drive: { active: false, storageUsed: null }, sources: [], rootHref: null, github: { connectedRepos: 2 } })
      expect(io.startedIn.has('storage')).toBe(false)
    } finally {
      state.active = true
    }
  })

  it('repos switched off: no count asked, no GitHub entry (its port answers only while repos is on)', async () => {
    state.reposActive = false
    try {
      const { data } = await run('/drive')
      expect(data).toMatchObject({ github: null })
      expect(io.startedIn.has('repo-count')).toBe(false)
    } finally {
      state.reposActive = true
    }
  })
})
