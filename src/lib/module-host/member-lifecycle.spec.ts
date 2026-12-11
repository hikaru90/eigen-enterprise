import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearMemberLifecycle,
  MemberRemovalBlockedError,
  memberLifecycleModules,
  runMemberRemoved,
  setMemberLifecycle,
} from './member-lifecycle'
import { clearLoadedModules } from './mount-table'

/**
 * The member lifecycle hooks on the host side: every loaded module's memberRemoved runs with its
 * own context; a failing one is logged with its module id, does not skip the others, and blocks
 * the removal with an error naming it; an unmounted module is no longer called.
 */
describe('runMemberRemoved', () => {
  afterEach(() => {
    for (const id of memberLifecycleModules()) clearMemberLifecycle(id)
  })
  clearLoadedModules() // the module table counts as ready

  it('calls every registered hook with its module context and the member id', async () => {
    const recap = vi.fn(async () => {})
    const other = vi.fn(async () => {})
    setMemberLifecycle('recap', { memberRemoved: recap }, { moduleId: 'recap' })
    setMemberLifecycle('other', { memberRemoved: other }, { moduleId: 'other' })
    expect(await runMemberRemoved('u1')).toEqual({ modules: ['other', 'recap'] })
    expect(recap).toHaveBeenCalledWith({ moduleId: 'recap' }, { memberId: 'u1' })
    expect(other).toHaveBeenCalledWith({ moduleId: 'other' }, { memberId: 'u1' })
  })

  it('a module without the hook is not registered', async () => {
    setMemberLifecycle('quiet', undefined, {})
    setMemberLifecycle('quiet2', {}, {})
    expect(memberLifecycleModules()).toEqual([])
  })

  it('a failing hook blocks the removal, is logged with its module id, and the others still run', async () => {
    const log = vi.fn()
    const ok = vi.fn(async () => {})
    setMemberLifecycle('broken', { memberRemoved: async () => { throw new Error('db down') } }, {})
    setMemberLifecycle('fine', { memberRemoved: ok }, {})
    const run = runMemberRemoved('u2', log)
    await expect(run).rejects.toBeInstanceOf(MemberRemovalBlockedError)
    await expect(run).rejects.toThrow(/broken: db down.*The member was not removed/)
    expect(ok).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[modules] broken: memberRemoved failed for member u2'), expect.any(Error))
  })

  it('an unmounted module is no longer called', async () => {
    const hook = vi.fn(async () => {})
    setMemberLifecycle('gone', { memberRemoved: hook }, {})
    clearMemberLifecycle('gone')
    await runMemberRemoved('u3')
    expect(hook).not.toHaveBeenCalled()
  })

  it('refuses an empty member id', async () => {
    await expect(runMemberRemoved('')).rejects.toThrow(/no member id/)
  })
})
