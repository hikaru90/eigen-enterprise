import { describe, expect, it, vi } from 'vitest'

const liveRecapDeps = vi.fn(async () => {
  throw new Error('no live deps in this spec')
})
vi.mock('./live', () => ({ liveRecapDeps }))

import { officialTestContext } from '../../contracts/sdk/official/test-kernel'
import recap, { recapTick } from './official'

// The SDK test kernel: no core, no database; every service the test did not give fails loud.
const ctx = (active: boolean) => officialTestContext({ moduleId: 'recap', active: active ? ['recap'] : [] })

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
  it('a removed member goes through the live store (lifecycle.memberRemoved); a failure propagates and blocks the removal', async () => {
    const forgetMember = vi.fn(async () => ({ settings: 1, deliveries: 3 }))
    liveRecapDeps.mockResolvedValueOnce({ store: { forgetMember } } as never)
    await recap.lifecycle.memberRemoved(ctx(false), { memberId: 'u1' })
    expect(forgetMember).toHaveBeenCalledWith('u1')
    liveRecapDeps.mockRejectedValueOnce(new Error('mod_recap unreachable'))
    await expect(recap.lifecycle.memberRemoved(ctx(true), { memberId: 'u1' })).rejects.toThrow('mod_recap unreachable')
  })
})
