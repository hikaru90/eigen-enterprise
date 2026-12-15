import type { OfficialModuleContext } from './module'
import { describe, expect, it } from 'vitest'
import { notificationsOf, type WithNotifications } from './notifications'
import { memoryNotifications } from './test-kernel'

const ctxWith = (moduleId: string, host?: WithNotifications['notifications']) =>
  ({ moduleId, ...(host ? { notifications: host } : {}) }) as unknown as OfficialModuleContext

describe('notificationsOf(ctx) (coreApi 1.7.0: bell notices from a module)', () => {
  it('binds the module id; the same key for the same person is added once (and pushed once)', async () => {
    const host = memoryNotifications()
    const calls = notificationsOf(ctxWith('calls', host))
    const notice = { key: 'call:c1:added', title: 'Ana added you to a call', detail: 'Weekly sync', href: '/m/calls/c1' }
    expect(await calls.notify('ben', notice)).toEqual({ added: true })
    expect(await calls.notify('ben', notice)).toEqual({ added: false })
    expect(await calls.notify('sam', notice)).toEqual({ added: true })
    expect(await notificationsOf(ctxWith('calendar', host)).notify('ben', notice)).toEqual({ added: true })
    expect(host.notices.map((n) => [n.moduleId, n.personId])).toEqual([['calls', 'ben'], ['calls', 'sam'], ['calendar', 'ben']])
    expect(host.pushed).toEqual(['module:calls:call:c1:added', 'module:calls:call:c1:added', 'module:calendar:call:c1:added'])
  })

  it('fails loud without a host, and on an href that leaves the app', async () => {
    expect(() => notificationsOf(ctxWith('calls'))).toThrow(/no notifications service/)
    const calls = notificationsOf(ctxWith('calls', memoryNotifications()))
    await expect(calls.notify('ben', { key: 'k', title: 'T', href: 'https://evil.example' })).rejects.toThrow(/href/)
  })
})
