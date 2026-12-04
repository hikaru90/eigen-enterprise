import { describe, expect, it, vi } from 'vitest'

vi.mock('$env/dynamic/private', () => ({ default: {}, env: {} }))
const liveRecapDeps = vi.fn(async () => {
  throw new Error('no live deps in this spec')
})
vi.mock('./live', () => ({ liveRecapDeps }))

import recap, { recapTick } from './official'

const ctx = (active: boolean) => ({ activations: { get: async () => active } }) as never

describe('recap as an official module', () => {
  it('gives the registry its four tools and the notification inbox its recap.inbox port; needs no other module', () => {
    expect(recap.tools(ctx(true)).map((t) => t.name)).toEqual(['recap.settings_get', 'recap.settings_set', 'recap.run_now', 'recap.latest'])
    expect(Object.keys(recap.ports(ctx(true)))).toEqual(['recap.inbox'])
    expect(recap.manifest.requires ?? []).toEqual([])
    expect(recap.manifest.system).toBe(true)
  })

  it('a tick while recap is switched off touches nothing (no database, no members)', async () => {
    await recapTick(ctx(false))
    expect(liveRecapDeps).not.toHaveBeenCalled()
  })

  it('a tick while recap is on runs the members’ recaps through the live deps', async () => {
    await expect(recapTick(ctx(true))).rejects.toThrow('no live deps in this spec')
    expect(liveRecapDeps).toHaveBeenCalledTimes(1)
  })
})
