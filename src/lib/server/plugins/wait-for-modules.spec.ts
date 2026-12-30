import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearLoadedModules, markOfficialModulesReady, officialModulesLoading } from '$lib/module-host/mount-table'
import { waitForModules } from './wait-for-modules'

function request(path: string, user: { id: string } | null) {
  const resolve = vi.fn(async () => new Response('page'))
  const answer = Promise.resolve(
    waitForModules({ event: { locals: { user }, url: new URL(`http://box${path}`) }, resolve } as never),
  )
  return { resolve, answer }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('waitForModules', () => {
  beforeEach(() => {
    clearLoadedModules()
    officialModulesLoading()
  })
  afterEach(() => clearLoadedModules())

  it('a signed-in page waits until the modules are loaded, then is answered', async () => {
    const { resolve, answer } = request('/', { id: 'ann' })
    await settle()
    expect(resolve).not.toHaveBeenCalled()
    markOfficialModulesReady()
    expect(await (await answer).text()).toBe('page')
  })

  it('sign-in and the release gate never wait', async () => {
    for (const { answer } of [request('/login', null), request('/api/health', { id: 'ann' })])
      expect(await (await answer).text()).toBe('page')
  })
})
