import type { IslandHostApi } from '../../../../contracts/official-module'
import { describe, expect, it, vi } from 'vitest'
import { setIslandHost } from './island.svelte'
import { invalidate } from './navigation'

/** `invalidate(dep)` in an island reruns only the core loads that depend on it (the island host's). */
describe('island shims: invalidate', () => {
  it("goes to the island host's invalidate with the dependency, never invalidateAll", async () => {
    const host = { invalidate: vi.fn(async () => {}), invalidateAll: vi.fn(async () => {}) }
    setIslandHost(host as unknown as IslandHostApi)
    const byUrl = (url: URL) => url.pathname === '/calls'
    await invalidate('app:calls')
    await invalidate(byUrl)
    expect(host.invalidate.mock.calls).toEqual([['app:calls'], [byUrl]])
    expect(host.invalidateAll).not.toHaveBeenCalled()
    setIslandHost(undefined)
  })
})
