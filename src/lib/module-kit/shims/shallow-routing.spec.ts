import type { IslandHostApi } from '../../../../contracts/official-module'
import { describe, expect, it } from 'vitest'
import { setIslandHost } from './island.svelte'
import { pushState, replaceState } from './navigation'
import { page } from './state'

/** §13 shallow routing in an island: the shims call the host's (the core's own) and page.state follows. */
describe('island shims: replaceState / pushState / page.state', () => {
  it("go through the island host and read the core's page.state back", () => {
    let state: Record<string, unknown> = {}
    const calls: string[] = []
    setIslandHost({
      replaceState: (url: string, s: Record<string, unknown>) => {
        calls.push(`replace ${url}`)
        state = s
      },
      pushState: (url: string, s: Record<string, unknown>) => {
        calls.push(`push ${url}`)
        state = s
      },
      pageState: () => state,
    } as unknown as IslandHostApi)
    replaceState('/messages?c=1', { thread: 't1' } as App.PageState)
    expect(page.state).toEqual({ thread: 't1' })
    pushState(new URL('https://os.test/messages?c=2'), {} as App.PageState)
    expect(calls).toEqual(['replace /messages?c=1', 'push https://os.test/messages?c=2'])
    expect(page.state).toEqual({})
    setIslandHost(undefined)
  })
})
