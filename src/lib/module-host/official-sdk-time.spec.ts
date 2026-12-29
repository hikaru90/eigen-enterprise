import { AsyncLocalStorage } from 'node:async_hooks'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ctx.time (contracts/sdk/official/time.ts) is read from module ticks too: Calendar's background
 * sync asks for the member's zone outside any request, where getDb() throws by design. Without a
 * context of its own every background sync failed and the connection was marked `error`.
 */
const { scope, withDbUserMock } = vi.hoisted(() => {
  const scope = { store: null as AsyncLocalStorage<string> | null }
  return { scope, withDbUserMock: vi.fn((userId: string, fn: () => Promise<unknown>) => scope.store!.run(userId, fn)) }
})
scope.store = new AsyncLocalStorage<string>()

vi.mock('$lib/server/db', () => ({ withDbUser: withDbUserMock, appDbAsyncLocal: { getStore: () => scope.store!.getStore() } }))
vi.mock('$lib/server/memory/user-timezone', () => ({
  getUserPreferredTimezone: async (personId: string) => {
    if (!scope.store!.getStore()) throw new Error('getDb() was called outside an active request (missing app DB context)')
    return `zone-of-${personId}`
  },
}))

describe('ctx.time.zoneOf', () => {
  beforeEach(() => vi.clearAllMocks())

  it('answers in background work, reading as that person', async () => {
    const { officialSdkTime } = await import('./official-sdk')
    await expect(officialSdkTime.zoneOf('ana')).resolves.toBe('zone-of-ana')
    expect(withDbUserMock).toHaveBeenCalledWith('ana', expect.any(Function))
  })

  it('uses the open context inside a request, without taking a second connection', async () => {
    const { officialSdkTime } = await import('./official-sdk')
    await expect(scope.store!.run('ana', () => officialSdkTime.zoneOf('ana'))).resolves.toBe('zone-of-ana')
    expect(withDbUserMock).not.toHaveBeenCalled()
  })
})
